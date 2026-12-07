// Vortex Soundpad — Native Windows Capture APO (Audio Processing Object)
// License: GNU General Public License v3.0 (GPL-3.0-or-later)
//
// In-place Stream Effect (SFX) Capture APO with full COM Aggregation support
// (required by Windows audiodg.exe!) that injects audio from Vortex Soundpad
// into a real physical Windows microphone via a lock-free SPMC broadcast ring
// buffer in Global Shared Memory (Global\VortexSoundpadApoBusV1).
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
#include <cstdio>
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
static constexpr wchar_t VORTEX_APO_LOG_PATH[] = L"C:\\ProgramData\\VortexSoundpad\\apo_diag.log";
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

// Non-RT lifecycle trace helper (NEVER called from APOProcess!)
static void apo_trace(const char* msg) {
    HANDLE h = CreateFileW(
        VORTEX_APO_LOG_PATH,
        FILE_APPEND_DATA,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        nullptr,
        OPEN_ALWAYS,
        FILE_ATTRIBUTE_NORMAL,
        nullptr);
    if (h == INVALID_HANDLE_VALUE) return;

    char line[256];
    int len = snprintf(line, sizeof(line), "[pid=%lu] %s\r\n", GetCurrentProcessId(), msg);
    if (len > 0) {
        DWORD written = 0;
        WriteFile(h, line, static_cast<DWORD>(len), &written, nullptr);
    }
    CloseHandle(h);
}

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

static DWORD default_channel_mask(WORD ch) {
    switch (ch) {
        case 1: return SPEAKER_FRONT_CENTER;
        case 2: return SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT;
        case 4: return SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT | SPEAKER_BACK_LEFT | SPEAKER_BACK_RIGHT;
        case 6: return KSAUDIO_SPEAKER_5POINT1;
        case 8: return KSAUDIO_SPEAKER_7POINT1_SURROUND;
        default: return 0;
    }
}

// ============================================================================
// Minimal Standalone IAudioMediaType for 32-bit IEEE Float Negotiation (S_FALSE)
// ============================================================================

class VortexFloatAudioMediaType final : public IAudioMediaType {
public:
    VortexFloatAudioMediaType(WORD channels, DWORD sampleRate, DWORD channelMask)
        : m_refCount(1) {
        ZeroMemory(&m_wfe, sizeof(m_wfe));
        m_wfe.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE;
        m_wfe.Format.nChannels = channels;
        m_wfe.Format.nSamplesPerSec = sampleRate;
        m_wfe.Format.wBitsPerSample = 32;
        m_wfe.Format.nBlockAlign = static_cast<WORD>(channels * 4);
        m_wfe.Format.nAvgBytesPerSec = sampleRate * m_wfe.Format.nBlockAlign;
        m_wfe.Format.cbSize = 22;
        m_wfe.Samples.wValidBitsPerSample = 32;
        m_wfe.dwChannelMask = channelMask != 0 ? channelMask : default_channel_mask(channels);
        m_wfe.SubFormat = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override {
        if (!ppvObject) return E_POINTER;
        *ppvObject = nullptr;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, __uuidof(IAudioMediaType))) {
            *ppvObject = static_cast<IAudioMediaType*>(this);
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

    HRESULT STDMETHODCALLTYPE IsCompressedFormat(BOOL* pfCompressed) override {
        if (!pfCompressed) return E_POINTER;
        *pfCompressed = FALSE;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE IsEqual(IAudioMediaType* pIAudioType, DWORD* pdwFlags) override {
        if (!pIAudioType || !pdwFlags) return E_POINTER;
        *pdwFlags = 0;

        const WAVEFORMATEX* other = pIAudioType->GetAudioFormat();
        if (!other) return E_INVALIDARG;

        if (is_ieee_float32_format(other)) {
            *pdwFlags |= AUDIOMEDIATYPE_EQUAL_FORMAT_TYPES;
            if (other->nChannels == m_wfe.Format.nChannels &&
                other->nSamplesPerSec == m_wfe.Format.nSamplesPerSec &&
                other->wBitsPerSample == m_wfe.Format.wBitsPerSample) {
                *pdwFlags |= AUDIOMEDIATYPE_EQUAL_FORMAT_DATA;
                *pdwFlags |= AUDIOMEDIATYPE_EQUAL_FORMAT_USER_DATA;
                return S_OK;
            }
        }
        return S_FALSE;
    }

    const WAVEFORMATEX* STDMETHODCALLTYPE GetAudioFormat() override {
        return &m_wfe.Format;
    }

    HRESULT STDMETHODCALLTYPE GetUncompressedAudioFormat(
        UNCOMPRESSEDAUDIOFORMAT* pUncompressedAudioFormat) override {
        if (!pUncompressedAudioFormat) return E_POINTER;
        pUncompressedAudioFormat->guidFormatType = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
        pUncompressedAudioFormat->dwSamplesPerFrame = m_wfe.Format.nChannels;
        pUncompressedAudioFormat->dwBytesPerSampleContainer = 4;
        pUncompressedAudioFormat->dwValidBitsPerSample = 32;
        pUncompressedAudioFormat->fFramesPerSecond = static_cast<FLOAT>(m_wfe.Format.nSamplesPerSec);
        pUncompressedAudioFormat->dwChannelMask = m_wfe.dwChannelMask;
        return S_OK;
    }

private:
    volatile LONG m_refCount;
    WAVEFORMATEXTENSIBLE m_wfe;
};

static HANDLE open_or_create_shared_bus(VortexApoSharedBus** outView) {
    *outView = nullptr;

    HANDLE hMap = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, VORTEX_APO_SHM_NAME);
    bool newlyCreated = false;

    if (!hMap) {
        SECURITY_ATTRIBUTES sa{};
        sa.nLength = sizeof(SECURITY_ATTRIBUTES);
        sa.bInheritHandle = FALSE;

        PSECURITY_DESCRIPTOR pSd = nullptr;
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
// VortexCaptureAPO COM Class (Supports COM Aggregation for Windows audiodg.exe!)
// ============================================================================

class VortexCaptureAPO final
    : public IAudioProcessingObject
    , public IAudioProcessingObjectRT
    , public IAudioProcessingObjectConfiguration
    , public IAudioSystemEffects2 {
public:
    // Non-delegating IUnknown inner object required for standard Win32 COM Aggregation
    class NonDelegatingUnknown final : public IUnknown {
    public:
        explicit NonDelegatingUnknown(VortexCaptureAPO* owner) : m_owner(owner) {}

        HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override {
            return m_owner->NonDelegatingQueryInterface(riid, ppvObject);
        }
        ULONG STDMETHODCALLTYPE AddRef() override {
            return m_owner->NonDelegatingAddRef();
        }
        ULONG STDMETHODCALLTYPE Release() override {
            return m_owner->NonDelegatingRelease();
        }
    private:
        VortexCaptureAPO* m_owner;
    };

    explicit VortexCaptureAPO(IUnknown* pUnkOuter)
        : m_innerUnknown(this)
        , m_pUnkOuter(pUnkOuter ? pUnkOuter : static_cast<IUnknown*>(&m_innerUnknown))
        , m_refCount(1)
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
        apo_trace(pUnkOuter ? "VortexCaptureAPO::ctor (aggregated)" : "VortexCaptureAPO::ctor (standalone)");
    }

    ~VortexCaptureAPO() {
        close_bus();
        InterlockedDecrement(&g_dllRefCount);
    }

    IUnknown* GetNonDelegatingUnknown() {
        return &m_innerUnknown;
    }

    // ---- Non-Delegating IUnknown (called by outer aggregator or when standalone) ----
    HRESULT NonDelegatingQueryInterface(REFIID riid, void** ppvObject) {
        if (!ppvObject) return E_POINTER;
        *ppvObject = nullptr;

        if (IsEqualIID(riid, IID_IUnknown)) {
            *ppvObject = static_cast<IUnknown*>(&m_innerUnknown);
            NonDelegatingAddRef();
            return S_OK;
        }

        if (IsEqualIID(riid, __uuidof(IAudioProcessingObject))) {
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

        // Delegate AddRef to outer unknown per COM Aggregation spec
        m_pUnkOuter->AddRef();
        return S_OK;
    }

    ULONG NonDelegatingAddRef() {
        return static_cast<ULONG>(InterlockedIncrement(&m_refCount));
    }

    ULONG NonDelegatingRelease() {
        ULONG ref = static_cast<ULONG>(InterlockedDecrement(&m_refCount));
        if (ref == 0) {
            delete this;
        }
        return ref;
    }

    // ---- Delegating IUnknown (exposed on all APO interfaces) ----
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override {
        return m_pUnkOuter->QueryInterface(riid, ppvObject);
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return m_pUnkOuter->AddRef();
    }

    ULONG STDMETHODCALLTYPE Release() override {
        return m_pUnkOuter->Release();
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
        *pTime = 0;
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
        char buf[96];
        snprintf(buf, sizeof(buf), "Initialize cbDataSize=%u hasData=%d", cbDataSize, pbyData ? 1 : 0);
        apo_trace(buf);
        ensure_bus_open();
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
            apo_trace("LockForProcess rejected non-float32 format");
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

        char buf[96];
        snprintf(buf, sizeof(buf), "LockForProcess OK sr=%u ch=%u bus=%d",
                 m_sampleRate, m_channels, m_bus ? 1 : 0);
        apo_trace(buf);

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
        apo_trace("UnlockForProcess");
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

        bool mixedAnyAudio = false;

        if (m_bus && m_bus->magic == VORTEX_APO_MAGIC) {
            InterlockedIncrement64(&m_bus->apo_heartbeat);

            LONG prodActive = InterlockedCompareExchange(&m_bus->producer_active, 0, 0);
            LONGLONG writePos = InterlockedCompareExchange64(&m_bus->producer_write_pos, 0, 0);

            if (prodActive != 0 && writePos > m_localReadPos) {
                if (inValid) {
                    if (outBuf != inBuf) {
                        std::memcpy(outBuf, inBuf, totalSamples * sizeof(float));
                    }
                } else {
                    std::memset(outBuf, 0, totalSamples * sizeof(float));
                }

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
                m_localReadPos = writePos;
                m_fracPos = 0.0;
            }
        }

        if (mixedAnyAudio) {
            outConn->u32BufferFlags = BUFFER_VALID;
        } else {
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
        if (!reqWf || reqWf->nChannels == 0 || reqWf->nChannels > 8 ||
            reqWf->nSamplesPerSec < 8000 || reqWf->nSamplesPerSec > 192000) {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        WORD targetCh = reqWf->nChannels;
        DWORD targetSr = reqWf->nSamplesPerSec;
        DWORD targetMask = 0;

        if (reqWf->wFormatTag == WAVE_FORMAT_EXTENSIBLE && reqWf->cbSize >= 22) {
            targetMask = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(reqWf)->dwChannelMask;
        }

        bool needsFloatNegotiation = !is_ieee_float32_format(reqWf);

        if (pOppositeFormat) {
            const WAVEFORMATEX* oppWf = pOppositeFormat->GetAudioFormat();
            if (!oppWf) return APOERR_FORMAT_NOT_SUPPORTED;
            if (oppWf->nChannels != targetCh || oppWf->nSamplesPerSec != targetSr) {
                targetCh = oppWf->nChannels;
                targetSr = oppWf->nSamplesPerSec;
                if (oppWf->wFormatTag == WAVE_FORMAT_EXTENSIBLE && oppWf->cbSize >= 22) {
                    targetMask = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(oppWf)->dwChannelMask;
                }
                needsFloatNegotiation = true;
            }
        }

        if (!needsFloatNegotiation) {
            pRequestedFormat->AddRef();
            *ppSupportedFormat = pRequestedFormat;
            return S_OK;
        }

        auto* floatFmt = new (std::nothrow) VortexFloatAudioMediaType(targetCh, targetSr, targetMask);
        if (!floatFmt) return E_OUTOFMEMORY;
        *ppSupportedFormat = floatFmt;

        char buf[120];
        snprintf(buf, sizeof(buf), "validate_format S_FALSE (PCM %u-bit -> Float32 %uHz %uch)",
                 reqWf->wBitsPerSample, targetSr, targetCh);
        apo_trace(buf);
        return S_FALSE;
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

    NonDelegatingUnknown m_innerUnknown;
    IUnknown* m_pUnkOuter;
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

        // Per COM Aggregation rules, when aggregated (pUnkOuter != nullptr),
        // the caller MUST request IID_IUnknown.
        if (pUnkOuter != nullptr && !IsEqualIID(riid, IID_IUnknown)) {
            apo_trace("CreateInstance rejected: aggregated request for non-IUnknown");
            return CLASS_E_NOAGGREGATION;
        }

        auto* apo = new (std::nothrow) VortexCaptureAPO(pUnkOuter);
        if (!apo) return E_OUTOFMEMORY;

        HRESULT hr = apo->NonDelegatingQueryInterface(riid, ppvObject);
        apo->NonDelegatingRelease();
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
        apo_trace("DllMain DLL_PROCESS_ATTACH");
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

    apo_trace("DllGetClassObject");
    auto* factory = new (std::nothrow) VortexCaptureAPOFactory();
    if (!factory) return E_OUTOFMEMORY;

    HRESULT hr = factory->QueryInterface(riid, ppv);
    factory->Release();
    return hr;
}
