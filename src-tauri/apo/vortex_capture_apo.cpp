// Vortex Soundpad — Native Windows Capture APO (Audio Processing Object)
// License: GNU General Public License v3.0 (GPL-3.0-or-later)
//
// In-place Stream Effect (SFX) Capture APO that injects audio from Vortex Soundpad
// into a real physical Windows microphone via a lock-free SPMC broadcast ring buffer
// in Global Shared Memory (Global\VortexSoundpadApoBusV1).
//
// Zero heap allocations, zero locks, zero syscalls inside APOProcess() (RT thread safe).

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <initguid.h>
#include <mmreg.h>
#include <ks.h>
#include <ksmedia.h>
#include <sddl.h>
#include <audioenginebaseapo.h>
#include <audiomediatype.h>
#include <cmath>
#include <cstdint>
#include <cstring>

#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "uuid.lib")

// ============================================================================
// CLSID & Shared Memory ABI (MUST match src-tauri/src/audio/apo_bridge.rs)
// ============================================================================

// {8F4C7B21-6E39-4D8A-9C15-3A2E5B7D9F01}
DEFINE_GUID(CLSID_VortexCaptureAPO,
    0x8f4c7b21, 0x6e39, 0x4d8a, 0x9c, 0x15, 0x3a, 0x2e, 0x5b, 0x7d, 0x9f, 0x01);

static constexpr wchar_t VORTEX_APO_SHM_NAME[] = L"Global\\VortexSoundpadApoBusV1";
static constexpr uint32_t VORTEX_APO_MAGIC = 0x56545841u; // "VTXA"
static constexpr uint32_t VORTEX_APO_VERSION = 1u;
static constexpr uint32_t VORTEX_APO_RING_FRAMES = 16384u; // power of 2 (~341ms @ 48kHz)
static constexpr uint32_t VORTEX_APO_RING_MASK = VORTEX_APO_RING_FRAMES - 1u;

#pragma pack(push, 8)
struct VortexApoSharedBus {
    uint32_t magic;
    uint32_t version;
    volatile LONG apo_sample_rate;
    volatile LONG apo_channels;
    volatile LONGLONG apo_heartbeat;
    volatile LONG apo_active_instances;
    volatile LONG producer_sample_rate;
    volatile LONGLONG producer_write_pos;
    volatile LONGLONG producer_heartbeat;
    volatile LONG producer_active;
    volatile LONG reserved;
    float ring_samples[VORTEX_APO_RING_FRAMES * 2];
};
#pragma pack(pop)

// Global DLL reference count
static volatile LONG g_dllRefCount = 0;

static inline float soft_limit(float x) {
    if (x > 0.95f || x < -0.95f) {
        return tanhf(x);
    }
    return x;
}

static bool is_ieee_float32_format(const WAVEFORMATEX* wf) {
    if (!wf || wf->nChannels == 0 || wf->nChannels > 8 || wf->nSamplesPerSec < 8000 ||
        wf->nSamplesPerSec > 192000 || wf->wBitsPerSample != 32) {
        return false;
    }
    if (wf->wFormatTag == WAVE_FORMAT_IEEE_FLOAT) {
        return true;
    }
    if (wf->wFormatTag == WAVE_FORMAT_EXTENSIBLE && wf->cbSize >= 22) {
        const auto* wfe = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(wf);
        return IsEqualGUID(wfe->SubFormat, KSDATAFORMAT_SUBTYPE_IEEE_FLOAT) != FALSE;
    }
    return false;
}

static HANDLE open_or_create_shared_bus(VortexApoSharedBus** outView) {
    *outView = nullptr;

    // First try opening an existing mapping
    HANDLE hMap = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, VORTEX_APO_SHM_NAME);
    bool newlyCreated = false;

    if (!hMap) {
        // audiodg.exe runs as NT AUTHORITY\LOCAL SERVICE (which has SeCreateGlobalPrivilege).
        // Create Global\ mapping with permissive DACL so non-elevated Vortex Soundpad
        // in user session 1+ can open and write into the ring buffer directly!
        SECURITY_ATTRIBUTES sa{};
        sa.nLength = sizeof(SECURITY_ATTRIBUTES);
        sa.bInheritHandle = FALSE;

        PSECURITY_DESCRIPTOR pSd = nullptr;
        // Grant Generic All to Everyone (WD), Authenticated Users (AU), LOCAL SERVICE (LS), SYSTEM (SY), Admins (BA)
        const wchar_t* sddl = L"D:(A;;GA;;;WD)(A;;GA;;;AU)(A;;GA;;;LS)(A;;GA;;;SY)(A;;GA;;;BA)";
        if (ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl, SDDL_REVISION_1, &pSd, nullptr)) {
            sa.lpSecurityDescriptor = pSd;
        }

        hMap = CreateFileMappingW(
            INVALID_HANDLE_VALUE,
            pSd ? &sa : nullptr,
            PAGE_READWRITE,
            0,
            static_cast<DWORD>(sizeof(VortexApoSharedBus)),
            VORTEX_APO_SHM_NAME);

        DWORD lastErr = GetLastError();
        if (pSd) {
            LocalFree(pSd);
        }

        if (!hMap) {
            return nullptr;
        }
        newlyCreated = (lastErr != ERROR_ALREADY_EXISTS);
    }

    auto* view = static_cast<VortexApoSharedBus*>(
        MapViewOfFile(hMap, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(VortexApoSharedBus)));
    if (!view) {
        CloseHandle(hMap);
        return nullptr;
    }

    if (newlyCreated || view->magic != VORTEX_APO_MAGIC || view->version != VORTEX_APO_VERSION) {
        ZeroMemory(view, sizeof(VortexApoSharedBus));
        view->version = VORTEX_APO_VERSION;
        MemoryBarrier();
        view->magic = VORTEX_APO_MAGIC;
    }

    *outView = view;
    return hMap;
}

// ============================================================================
// VortexCaptureAPO COM Class
// ============================================================================

class VortexCaptureAPO final
    : public IAudioProcessingObject
    , public IAudioProcessingObjectRT
    , public IAudioProcessingObjectConfiguration
    , public IAudioSystemEffects2 {
public:
    VortexCaptureAPO()
        : m_refCount(1)
        , m_locked(false)
        , m_sampleRate(48000)
        , m_channels(1)
        , m_hMap(nullptr)
        , m_bus(nullptr)
        , m_localReadPos(0)
        , m_fracPos(0.0)
        , m_prevL(0.0f)
        , m_prevR(0.0f) {
        InterlockedIncrement(&g_dllRefCount);
    }

    ~VortexCaptureAPO() {
        close_bus();
        InterlockedDecrement(&g_dllRefCount);
    }

    // ---- IUnknown ----
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override {
        if (!ppvObject) return E_POINTER;
        *ppvObject = nullptr;

        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, __uuidof(IAudioProcessingObject))) {
            *ppvObject = static_cast<IAudioProcessingObject*>(this);
        } else if (IsEqualIID(riid, __uuidof(IAudioProcessingObjectRT))) {
            *ppvObject = static_cast<IAudioProcessingObjectRT*>(this);
        } else if (IsEqualIID(riid, __uuidof(IAudioProcessingObjectConfiguration))) {
            *ppvObject = static_cast<IAudioProcessingObjectConfiguration*>(this);
        } else if (IsEqualIID(riid, __uuidof(IAudioSystemEffects))) {
            *ppvObject = static_cast<IAudioSystemEffects*>(this);
        } else if (IsEqualIID(riid, __uuidof(IAudioSystemEffects2))) {
            *ppvObject = static_cast<IAudioSystemEffects2*>(this);
        } else {
            return E_NOINTERFACE;
        }

        AddRef();
        return S_OK;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return static_cast<ULONG>(InterlockedIncrement(&m_refCount));
    }

    ULONG STDMETHODCALLTYPE Release() override {
        ULONG ref = static_cast<ULONG>(InterlockedDecrement(&m_refCount));
        if (ref == 0) {
            delete this;
        }
        return ref;
    }

    // ---- IAudioProcessingObject ----
    HRESULT STDMETHODCALLTYPE Reset() override {
        if (m_bus) {
            m_localReadPos = InterlockedCompareExchange64(&m_bus->producer_write_pos, 0, 0);
        }
        m_fracPos = 0.0;
        m_prevL = 0.0f;
        m_prevR = 0.0f;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetLatency(HNSTIME* pTime) override {
        if (!pTime) return E_POINTER;
        *pTime = 0; // Zero algorithmic delay
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetRegistrationProperties(APO_REG_PROPERTIES** ppRegProps) override {
        if (!ppRegProps) return E_POINTER;
        *ppRegProps = nullptr;

        auto* props = static_cast<APO_REG_PROPERTIES*>(CoTaskMemAlloc(sizeof(APO_REG_PROPERTIES)));
        if (!props) return E_OUTOFMEMORY;

        ZeroMemory(props, sizeof(APO_REG_PROPERTIES));
        props->clsid = CLSID_VortexCaptureAPO;
        props->Flags = static_cast<APO_FLAG>(
            APO_FLAG_INPLACE |
            APO_FLAG_SAMPLESPERFRAME_MUST_MATCH |
            APO_FLAG_FRAMESPERSECOND_MUST_MATCH |
            APO_FLAG_BITSPERSAMPLE_MUST_MATCH);
        wcsncpy_s(props->szFriendlyName, L"Vortex Soundpad Capture APO", _TRUNCATE);
        wcsncpy_s(props->szCopyrightInfo, L"Vortex Soundpad (GPL-3.0)", _TRUNCATE);
        props->u32MajorVersion = 1;
        props->u32MinorVersion = 0;
        props->u32MinInputConnections = 1;
        props->u32MaxInputConnections = 1;
        props->u32MinOutputConnections = 1;
        props->u32MaxOutputConnections = 1;
        props->u32MaxInstances = 0xFFFFFFFFu;
        props->u32NumAPOInterfaces = 1;
        props->iidAPOInterfaceList[0] = __uuidof(IAudioProcessingObject);

        *ppRegProps = props;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE Initialize(UINT32 cbDataSize, BYTE* pbyData) override {
        if (pbyData && cbDataSize >= sizeof(APOInitBaseStruct)) {
            const auto* base = reinterpret_cast<const APOInitBaseStruct*>(pbyData);
            if (!IsEqualCLSID(base->clsid, CLSID_VortexCaptureAPO)) {
                return E_INVALIDARG;
            }
        }
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE IsInputFormatSupported(
        IAudioMediaType* pOppositeFormat,
        IAudioMediaType* pRequestedInputFormat,
        IAudioMediaType** ppSupportedInputFormat) override {
        return validate_format(pOppositeFormat, pRequestedInputFormat, ppSupportedInputFormat);
    }

    HRESULT STDMETHODCALLTYPE IsOutputFormatSupported(
        IAudioMediaType* pOppositeFormat,
        IAudioMediaType* pRequestedOutputFormat,
        IAudioMediaType** ppSupportedOutputFormat) override {
        return validate_format(pOppositeFormat, pRequestedOutputFormat, ppSupportedOutputFormat);
    }

    HRESULT STDMETHODCALLTYPE GetInputChannelCount(UINT32* pu32ChannelCount) override {
        if (!pu32ChannelCount) return E_POINTER;
        *pu32ChannelCount = m_channels;
        return S_OK;
    }

    // ---- IAudioProcessingObjectConfiguration ----
    HRESULT STDMETHODCALLTYPE LockForProcess(
        UINT32 u32NumInputConnections,
        APO_CONNECTION_DESCRIPTOR** ppInputConnections,
        UINT32 u32NumOutputConnections,
        APO_CONNECTION_DESCRIPTOR** ppOutputConnections) override {
        if (m_locked) return APOERR_APO_LOCKED;
        if (u32NumInputConnections != 1 || u32NumOutputConnections != 1 ||
            !ppInputConnections || !ppOutputConnections ||
            !ppInputConnections[0] || !ppOutputConnections[0]) {
            return E_INVALIDARG;
        }

        IAudioMediaType* pFmt = ppInputConnections[0]->pFormat;
        if (!pFmt) return E_INVALIDARG;

        const WAVEFORMATEX* wf = pFmt->GetAudioFormat();
        if (!is_ieee_float32_format(wf)) {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        m_sampleRate = wf->nSamplesPerSec;
        m_channels = wf->nChannels;

        ensure_bus_open();
        if (m_bus) {
            InterlockedExchange(&m_bus->apo_sample_rate, static_cast<LONG>(m_sampleRate));
            InterlockedExchange(&m_bus->apo_channels, static_cast<LONG>(m_channels));
            InterlockedIncrement(&m_bus->apo_active_instances);
            m_localReadPos = InterlockedCompareExchange64(&m_bus->producer_write_pos, 0, 0);
        }

        m_fracPos = 0.0;
        m_prevL = 0.0f;
        m_prevR = 0.0f;
        m_locked = true;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE UnlockForProcess() override {
        if (!m_locked) return APOERR_ALREADY_UNLOCKED;
        if (m_bus) {
            LONG remaining = InterlockedDecrement(&m_bus->apo_active_instances);
            if (remaining < 0) {
                InterlockedExchange(&m_bus->apo_active_instances, 0);
            }
        }
        m_locked = false;
        return S_OK;
    }

    // ---- IAudioProcessingObjectRT (REAL-TIME AUDIO THREAD — NO ALLOCS / NO LOCKS!) ----
    void STDMETHODCALLTYPE APOProcess(
        UINT32 u32NumInputConnections,
        APO_CONNECTION_PROPERTY** ppInputConnections,
        UINT32 u32NumOutputConnections,
        APO_CONNECTION_PROPERTY** ppOutputConnections) override {
        if (u32NumInputConnections < 1 || u32NumOutputConnections < 1 ||
            !ppInputConnections || !ppOutputConnections ||
            !ppInputConnections[0] || !ppOutputConnections[0]) {
            return;
        }

        APO_CONNECTION_PROPERTY* inConn = ppInputConnections[0];
        APO_CONNECTION_PROPERTY* outConn = ppOutputConnections[0];
        const UINT32 frames = inConn->u32ValidFrameCount;
        outConn->u32ValidFrameCount = frames;

        const float* inBuf = reinterpret_cast<const float*>(inConn->pBuffer);
        float* outBuf = reinterpret_cast<float*>(outConn->pBuffer);
        const UINT32 ch = m_channels > 0 ? m_channels : 1;
        const size_t totalSamples = static_cast<size_t>(frames) * static_cast<size_t>(ch);

        const bool inValid = (inConn->u32BufferFlags == BUFFER_VALID) && (inBuf != nullptr);
        const bool inSilent = (inConn->u32BufferFlags == BUFFER_SILENT);

        if (!outBuf || frames == 0) {
            outConn->u32BufferFlags = inConn->u32BufferFlags;
            return;
        }

        // Default: check shared bus from Vortex Soundpad
        bool mixedAnyAudio = false;

        if (m_bus && m_bus->magic == VORTEX_APO_MAGIC) {
            InterlockedIncrement64(&m_bus->apo_heartbeat);

            LONG prodActive = InterlockedCompareExchange(&m_bus->producer_active, 0, 0);
            LONGLONG writePos = InterlockedCompareExchange64(&m_bus->producer_write_pos, 0, 0);

            if (prodActive != 0 && writePos > m_localReadPos) {
                // Ensure output buffer has input mic samples (or silence if BUFFER_SILENT)
                if (inValid) {
                    if (outBuf != inBuf) {
                        std::memcpy(outBuf, inBuf, totalSamples * sizeof(float));
                    }
                } else {
                    std::memset(outBuf, 0, totalSamples * sizeof(float));
                }

                // Catch up if consumer fell behind or producer restarted
                LONGLONG avail = writePos - m_localReadPos;
                if (avail > static_cast<LONGLONG>(VORTEX_APO_RING_FRAMES - 1024)) {
                    LONGLONG keep = static_cast<LONGLONG>(frames) * 2;
                    if (keep > static_cast<LONGLONG>(VORTEX_APO_RING_FRAMES / 4)) {
                        keep = static_cast<LONGLONG>(VORTEX_APO_RING_FRAMES / 4);
                    }
                    m_localReadPos = writePos - keep;
                    m_fracPos = 0.0;
                }

                LONG prodSrRaw = InterlockedCompareExchange(&m_bus->producer_sample_rate, 0, 0);
                const uint32_t prodSr = (prodSrRaw >= 8000 && prodSrRaw <= 192000)
                    ? static_cast<uint32_t>(prodSrRaw)
                    : m_sampleRate;

                if (prodSr == m_sampleRate) {
                    for (UINT32 f = 0; f < frames; ++f) {
                        float sl = 0.0f;
                        float sr = 0.0f;
                        if (m_localReadPos < writePos) {
                            uint32_t idx = static_cast<uint32_t>(m_localReadPos) & VORTEX_APO_RING_MASK;
                            sl = m_bus->ring_samples[idx * 2];
                            sr = m_bus->ring_samples[idx * 2 + 1];
                            m_localReadPos++;
                        }
                        mix_frame(outBuf, f, ch, sl, sr);
                    }
                } else {
                    const double step = static_cast<double>(prodSr) / static_cast<double>(m_sampleRate);
                    for (UINT32 f = 0; f < frames; ++f) {
                        while (m_fracPos >= 1.0) {
                            if (m_localReadPos < writePos) {
                                uint32_t idx = static_cast<uint32_t>(m_localReadPos) & VORTEX_APO_RING_MASK;
                                m_prevL = m_bus->ring_samples[idx * 2];
                                m_prevR = m_bus->ring_samples[idx * 2 + 1];
                                m_localReadPos++;
                            } else {
                                m_prevL = 0.0f;
                                m_prevR = 0.0f;
                            }
                            m_fracPos -= 1.0;
                        }

                        float nextL = 0.0f;
                        float nextR = 0.0f;
                        if (m_localReadPos < writePos) {
                            uint32_t idx = static_cast<uint32_t>(m_localReadPos) & VORTEX_APO_RING_MASK;
                            nextL = m_bus->ring_samples[idx * 2];
                            nextR = m_bus->ring_samples[idx * 2 + 1];
                        }
                        const float t = static_cast<float>(m_fracPos);
                        const float sl = m_prevL + (nextL - m_prevL) * t;
                        const float sr = m_prevR + (nextR - m_prevR) * t;
                        m_fracPos += step;

                        mix_frame(outBuf, f, ch, sl, sr);
                    }
                }

                mixedAnyAudio = true;
            } else if (writePos < m_localReadPos || prodActive == 0) {
                // Keep read cursor synced with latest write pos when idle
                m_localReadPos = writePos;
                m_fracPos = 0.0;
            }
        }

        if (mixedAnyAudio) {
            outConn->u32BufferFlags = BUFFER_VALID;
        } else {
            // Pure bit-exact passthrough of the user's physical microphone
            if (inValid && outBuf != inBuf) {
                std::memcpy(outBuf, inBuf, totalSamples * sizeof(float));
            } else if (inSilent) {
                // Preserve silence flag cleanly
            }
            outConn->u32BufferFlags = inConn->u32BufferFlags;
        }
    }

    UINT32 STDMETHODCALLTYPE CalcInputFrames(UINT32 u32OutputFrameCount) override {
        return u32OutputFrameCount;
    }

    UINT32 STDMETHODCALLTYPE CalcOutputFrames(UINT32 u32InputFrameCount) override {
        return u32InputFrameCount;
    }

    // ---- IAudioSystemEffects2 ----
    HRESULT STDMETHODCALLTYPE GetEffectsList(
        LPGUID* ppEffectsIds,
        UINT* pcEffects,
        HANDLE /*Event*/) override {
        if (!ppEffectsIds || !pcEffects) return E_POINTER;
        *ppEffectsIds = nullptr;
        *pcEffects = 0;
        return S_OK;
    }

private:
    static inline void mix_frame(float* outBuf, UINT32 frame, UINT32 ch, float sl, float sr) {
        if (ch == 1) {
            const float mono = (sl + sr) * 0.5f;
            outBuf[frame] = soft_limit(outBuf[frame] + mono);
        } else {
            const size_t base = static_cast<size_t>(frame) * static_cast<size_t>(ch);
            outBuf[base] = soft_limit(outBuf[base] + sl);
            outBuf[base + 1] = soft_limit(outBuf[base + 1] + sr);
        }
    }

    HRESULT validate_format(
        IAudioMediaType* pOppositeFormat,
        IAudioMediaType* pRequestedFormat,
        IAudioMediaType** ppSupportedFormat) {
        if (!pRequestedFormat || !ppSupportedFormat) return E_POINTER;
        *ppSupportedFormat = nullptr;

        const WAVEFORMATEX* reqWf = pRequestedFormat->GetAudioFormat();
        if (!is_ieee_float32_format(reqWf)) {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        if (pOppositeFormat) {
            const WAVEFORMATEX* oppWf = pOppositeFormat->GetAudioFormat();
            if (!oppWf ||
                oppWf->nChannels != reqWf->nChannels ||
                oppWf->nSamplesPerSec != reqWf->nSamplesPerSec ||
                oppWf->wBitsPerSample != reqWf->wBitsPerSample) {
                return APOERR_FORMAT_NOT_SUPPORTED;
            }
        }

        pRequestedFormat->AddRef();
        *ppSupportedFormat = pRequestedFormat;
        return S_OK;
    }

    void ensure_bus_open() {
        if (m_bus) return;
        m_hMap = open_or_create_shared_bus(&m_bus);
    }

    void close_bus() {
        if (m_bus) {
            UnmapViewOfFile(m_bus);
            m_bus = nullptr;
        }
        if (m_hMap) {
            CloseHandle(m_hMap);
            m_hMap = nullptr;
        }
    }

    volatile LONG m_refCount;
    bool m_locked;
    uint32_t m_sampleRate;
    uint32_t m_channels;
    HANDLE m_hMap;
    VortexApoSharedBus* m_bus;
    LONGLONG m_localReadPos;
    double m_fracPos;
    float m_prevL;
    float m_prevR;
};

// ============================================================================
// COM Class Factory & DLL Entry Points
// ============================================================================

class VortexCaptureAPOFactory final : public IClassFactory {
public:
    VortexCaptureAPOFactory() : m_refCount(1) {
        InterlockedIncrement(&g_dllRefCount);
    }

    ~VortexCaptureAPOFactory() {
        InterlockedDecrement(&g_dllRefCount);
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override {
        if (!ppvObject) return E_POINTER;
        *ppvObject = nullptr;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IClassFactory)) {
            *ppvObject = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return static_cast<ULONG>(InterlockedIncrement(&m_refCount));
    }

    ULONG STDMETHODCALLTYPE Release() override {
        ULONG ref = static_cast<ULONG>(InterlockedDecrement(&m_refCount));
        if (ref == 0) {
            delete this;
        }
        return ref;
    }

    HRESULT STDMETHODCALLTYPE CreateInstance(
        IUnknown* pUnkOuter,
        REFIID riid,
        void** ppvObject) override {
        if (!ppvObject) return E_POINTER;
        *ppvObject = nullptr;
        if (pUnkOuter != nullptr) return CLASS_E_NOAGGREGATION;

        auto* apo = new (std::nothrow) VortexCaptureAPO();
        if (!apo) return E_OUTOFMEMORY;

        HRESULT hr = apo->QueryInterface(riid, ppvObject);
        apo->Release();
        return hr;
    }

    HRESULT STDMETHODCALLTYPE LockServer(BOOL fLock) override {
        if (fLock) {
            InterlockedIncrement(&g_dllRefCount);
        } else {
            InterlockedDecrement(&g_dllRefCount);
        }
        return S_OK;
    }

private:
    volatile LONG m_refCount;
};

extern "C" BOOL WINAPI DllMain(HINSTANCE hinstDLL, DWORD fdwReason, LPVOID /*lpvReserved*/) {
    if (fdwReason == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(hinstDLL);
    }
    return TRUE;
}

extern "C" HRESULT __stdcall DllCanUnloadNow() {
    return (g_dllRefCount == 0) ? S_OK : S_FALSE;
}

extern "C" HRESULT __stdcall DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (!IsEqualCLSID(rclsid, CLSID_VortexCaptureAPO)) {
        return CLASS_E_CLASSNOTAVAILABLE;
    }

    auto* factory = new (std::nothrow) VortexCaptureAPOFactory();
    if (!factory) return E_OUTOFMEMORY;

    HRESULT hr = factory->QueryInterface(riid, ppv);
    factory->Release();
    return hr;
}
