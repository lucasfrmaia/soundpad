# Vortex Soundpad — Desktop Audio Studio

<p align="center">
  <strong>Soundpad open-source Plug &amp; Play de alta performance para Windows 10/11</strong><br/>
  Construído com <strong>Rust + Tauri 2 + Capture APO nativo (C++)</strong> no backend e <strong>React 18 + TypeScript + Tailwind CSS</strong> no frontend.
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GPL v3" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20(x64)-0078D6?logo=windows&logoColor=white" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/Audio-Native%20Capture%20APO-A3E635?logoColor=black" alt="Native Capture APO" />
  <img src="https://img.shields.io/badge/Tauri-2.x-FFC131?logo=tauri&logoColor=black" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-2021-DEA584?logo=rust&logoColor=black" alt="Rust" />
  <img src="https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
</p>

---

O **Vortex Soundpad** é um estúdio desktop completo e **100% Plug & Play** de soundboard projetado para chamadas no **Discord**, jogos online, gravações e transmissões ao vivo. Ele utiliza um **Windows Capture APO nativo** (`vortex_capture_apo.dll`) acoplado diretamente ao seu **microfone físico real** dentro do serviço de áudio do Windows (`audiodg.exe`) — **sem precisar de VB-CABLE, sem microfone virtual e sem trocar o microfone no Discord**.

Além do motor de áudio em **Rust** de baixa latência, o app inclui captura nativa de áudio por aplicativo (**App Mic** via WASAPI Process Loopback), alteração de velocidade preservando o tom da voz (**WSOLA DSP**), controle independente de volume do retorno nos fones, editor não-destrutivo de waveform em tempo real, importador de áudio por URL (**YouTube / Instagram Reels** com `yt-dlp` embutido) e suporte multilíngue extensível.

---

## Sumário

- [Principais Funcionalidades](#principais-funcionalidades)
- [Arquitetura do Fluxo de Áudio (Capture APO)](#arquitetura-do-fluxo-de-áudio-capture-apo)
- [Stack Tecnológica](#stack-tecnológica)
- [Estrutura do Projeto](#estrutura-do-projeto)
- [Instalação e Configuração (Plug & Play)](#instalação-e-configuração-plug--play)
- [Dica para Discord (Áudio Limpo sem Abafar)](#dica-para-discord-áudio-limpo-sem-abafar)
- [Atalhos de Teclado](#atalhos-de-teclado)
- [Internacionalização (i18n) e Como Adicionar Idiomas](#internacionalização-i18n-e-como-adicionar-idiomas)
- [Desenvolvimento e Build](#desenvolvimento-e-build)
- [Armazenamento Local e Dados](#armazenamento-local-e-dados)
- [Serviços & Termos de Uso](#serviços--termos-de-uso)
- [Autor e Créditos](#autor-e-créditos)
- [Como Contribuir](#como-contribuir)
- [Licença (GNU GPL v3.0)](#licença-gnu-gpl-v30)

---

## Principais Funcionalidades

### 1. Injeção Direta no Microfone Físico (Native Windows Capture APO — Plug & Play)
- **Zero driver virtual externo**: injeta os sons do Soundpad e do **App Mic** diretamente no seu microfone físico real usando uma DLL COM nativa x64 (`vortex_capture_apo.dll`) carregada pelo `audiodg.exe`.
- **Barramento broadcast SPMC lock-free em memória compartilhada** (`Global\VortexSoundpadApoBusV1`): zero alocações e zero locks na thread real-time de áudio; múltiplos programas (Discord, OBS, jogos, Gravador de Voz) podem usar o microfone simultaneamente sem interferência.
- **Ativação e restauração em 1 clique nas Configurações**: instala/registra o APO com backup automático das chaves originais do Registro, reinicia o serviço `Audiosrv`, permite testar a conexão ao vivo (**Testar Conexão APO**) e restaurar o microfone ao estado original a qualquer momento.
- **Sem voz duplicada**: sua voz continua passando nativamente pelo microfone físico (passthrough bit-exato quando nenhum som está tocando).

### 2. Soundboard & Biblioteca Inteligente
- **Formatos suportados nativamente** (`Symphonia`): `MP3`, `WAV`, `FLAC`, `OGG` e `M4A/AAC`.
- **Sincronização em tempo real (`notify`)**: monitora a pasta da biblioteca e reconcilia arquivos adicionados, removidos ou renomeados via fingerprint parcial **SHA-256**, preservando favoritos, coleções, volume, velocidade e ordem personalizada.
- **Organização & UX**:
  - Coleções personalizadas, Favoritos, busca *accent-insensitive*, 8 modos de ordenação + **Drag-and-Drop** (`@dnd-kit`), visualização em Grade/Lista.
  - Recolhimento automático dos outros cards abertos ao clicar em **Play**.
  - Modal espaçoso de **Renomeação** e modal **Informações do Áudio (`i`)** com caminho completo, cópia em 1 clique, formato, duração, tamanho, taxa de amostragem, canais, coleções e abertura direta no **Windows Explorer** (`/select`).

### 3. Motor de Áudio Nativo, WSOLA DSP & Retorno Independente nos Fones
- **Volume Individual (`0%–200%`, passo `1%`)** e **Velocidade Individual (`0.50x–2.00x`)** com barras perfeitamente simétricas (`100%` / `1.00x` no centro exato).
- **WSOLA (Waveform Similarity Overlap-Add)** com correlação cruzada normalizada e crossfade de 16 ms: altera a velocidade preservando o pitch original sem estalos.
- **Volume do Retorno nos Fones independente (`0%–200%`)**: controle na **Barra Superior** (com mute rápido em 1 clique) e nas **Configurações** que ajusta **apenas** o que você ouve nos seus fones, sem alterar o volume enviado ao microfone.
- **Proteção contra Clipping configurável** (*Soft Limiter Tanh*, *Hard Clamp*, *Auto-Normalize*) e **persistência independente** de Volume e Velocidade.

### 4. App Mic — Áudio de Qualquer Aplicativo no Microfone
- Usa **WASAPI Process Loopback** nativo do Windows 10/11 para capturar o áudio isolado de um programa aberto (ex.: **Chrome, Opera, Edge, Firefox, Spotify, VLC, jogos**) e injetar direto no seu microfone físico via Capture APO — sem eco nos seus fones.
- **Segurança anti-esquecimento**: desativa **imediatamente** ao sair da aba **App Mic** ou ao fechar o app, com VU meter ao vivo, selo vermelho pulsante e **badge dinâmico no ícone da janela / barra de tarefas do Windows**.
- **Aviso de risco de eco** em apps de chamada de voz (Discord, Teams, Zoom).

### 5. Editor de Waveform Não-Destrutivo com Preview em Tempo Real
- Waveform multi-resolução em **Canvas 2D** com agulha animada a **60 FPS** e barra de progresso em tempo real.
- Divisão na agulha (**`S`**), movimentação de clipes, exclusão (**`Delete`**), *Ripple Delete* (**`Shift+Delete`**), **Undo/Redo** (`Ctrl+Z` / `Ctrl+Y`) e exportação como novo arquivo ou substituição segura.

### 6. Importador de Mídia por URL (`yt-dlp` embutido + `ffmpeg`)
- Baixa áudios de links do **YouTube**, **Instagram Reels** e demais sites suportados pelo `yt-dlp`, nomeando automaticamente com o título real do vídeo e salvando na pasta escolhida.
- **`yt-dlp.exe` já embutido no instalador** (com fallback de instalação em 1 clique).

### 7. Internacionalização (i18n), Tutorial Integrado & Termos de Uso
- Tradução completa em **Português (BR)** e **English (US)** com troca instantânea nas Configurações e persistência em SQLite.
- **Aba Guia / Tutorial interativo** dentro do próprio aplicativo com passo a passo para ativar o Capture APO, ajustar o Discord, usar o Soundboard, App Mic e Editor de Waveform.
- **Aba Sobre & Termos de Uso** dedicada na barra lateral esquerda com versão do programa, transparência dos componentes locais, licença GPL v3.0 e créditos do criador.

---

## Arquitetura do Fluxo de Áudio (Capture APO)

```mermaid
flowchart LR
    subgraph App["Vortex Soundpad (Rust / CPAL)"]
        SP["Soundboard / Editor<br/>(Symphonia + WSOLA DSP)"]
        APP["App Mic<br/>(WASAPI Process Loopback)"]
        MIX["AudioMixer<br/>(Multivoz + Master Volume)"]
        HOST["APO Host Engine<br/>(Render + Monitor Gain)"]
    end

    subgraph IPC["Memória Compartilhada (SPMC Lock-Free)"]
        SHM["Global\\VortexSoundpadApoBusV1<br/>(Ring Buffer Stereo Float32)"]
    end

    subgraph Windows["Windows Audio Engine"]
        PHONE["Seus Fones de Ouvido<br/>(Monitoramento Local — só Soundpad)"]
        MIC["Microfone Físico Real"]
        APO["vortex_capture_apo.dll<br/>(Capture SFX APO em audiodg.exe)"]
        APPS["Discord / Jogos / OBS / Gravador<br/>(Usando seu Microfone Normal!)"]
    end

    SP --> MIX --> HOST
    APP --> HOST
    HOST -->|"Somente Soundpad × Volume Fone"| PHONE
    HOST -->|"Soundpad + App Mic"| SHM
    MIC --> APO
    SHM --> APO
    APO -->|"Sua Voz Real + Soundpad + App Mic"| APPS
```

---

## Stack Tecnológica

| Camada | Tecnologias |
| :--- | :--- |
| **Desktop Runtime** | [Tauri 2](https://v2.tauri.app/) (`tauri`, `plugin-dialog`, `plugin-fs`, `plugin-shell`, `plugin-global-shortcut`) |
| **Native Audio APO** | **C++ (MSVC x64, `/MT`)**, COM Aggregation, `IAudioProcessingObject` / `IAudioProcessingObjectRT` / `IAudioSystemEffects2`, Global Shared Memory |
| **Backend & DSP** | **Rust** (Edition 2021), `cpal`, `symphonia`, `hound`, `windows` (`0.54` Win32/WASAPI), `parking_lot`, `crossbeam-channel` |
| **Persistência & FS** | `rusqlite` (SQLite bundled), `notify`, `sha2`, `trash` |
| **Frontend** | **React 18**, **TypeScript 5.6**, **Vite 5**, **Tailwind CSS 3**, `lucide-react`, `zustand`, `@tanstack/react-query`, `@dnd-kit` |
| **Mídia Externa** | `yt-dlp` (embutido no instalador) + `ffmpeg` |

---

## Estrutura do Projeto

```text
Soundpad/
├── LICENSE                             # GNU General Public License v3.0
├── README.md                           # Documentação completa
├── package.json                        # Dependências e scripts Frontend / Tauri
├── src/                                # Frontend (React + TypeScript)
│   ├── app/App.tsx                     # Shell principal, barra superior (Retorno Fone) e navegação
│   ├── components/
│   │   ├── audio/                      # SoundCard, RenameSoundModal, SoundInfoModal, OnboardingModal
│   │   ├── layout/                     # Sidebar, LibraryHeader
│   │   ├── ui/                         # ConfirmDialog
│   │   └── waveform/                   # WaveformCanvas (Canvas 2D + playhead 60 FPS)
│   ├── features/
│   │   ├── library/LibraryView.tsx     # Soundboard, coleções, favoritos, busca e Drag-and-Drop
│   │   ├── bridge/AppAudioBridgeView.tsx # App Mic (WASAPI Process Loopback)
│   │   ├── downloads/MediaDownloaderView.tsx # Importador YouTube & Instagram Reels
│   │   ├── editor/WaveformEditorView.tsx # Editor não-destrutivo de Waveform
│   │   ├── tutorial/TutorialView.tsx   # Aba de tutorial passo a passo integrado
│   │   ├── about/AboutTermsView.tsx    # Aba Sobre, Créditos, Serviços & Termos de Uso
│   │   └── settings/SettingsView.tsx   # Capture APO, Monitoramento, Idioma e Preferências
│   ├── hooks/useGlobalShortcuts.ts     # Sincronização com engine Rust + atalhos
│   ├── i18n/                           # Sistema multilíngue tipado (pt-BR, en-US)
│   ├── services/soundpadApi.ts         # Chamadas invoke() tipadas do Tauri
│   └── stores/useSoundpadStore.ts      # Estado global da UI (Zustand)
└── src-tauri/                          # Backend nativo (Rust + C++ APO + Tauri 2)
    ├── apo/
    │   ├── vortex_capture_apo.cpp      # Capture APO COM x64 (C++ + SPMC Ring Buffer)
    │   ├── vortex_capture_apo.def      # Exports COM (DllGetClassObject / DllCanUnloadNow)
    │   └── build_apo.ps1               # Script de compilação da DLL via MSVC cl.exe
    ├── resources/bin/
    │   ├── vortex_capture_apo.dll      # DLL Capture APO empacotada no instalador
    │   └── yt-dlp.exe                  # Binário yt-dlp empacotado no instalador
    └── src/
        ├── audio/
        │   ├── apo_bridge.rs           # Cliente Rust da memória compartilhada + probe ao vivo
        │   ├── apo_installer.rs        # Instalador/Restaurador UAC (COM, APO, FxProperties, Audiosrv)
        │   ├── app_capture.rs          # WASAPI Process Loopback por aplicativo
        │   ├── engine.rs / output.rs   # AudioEngine e host stream de baixa latência
        │   ├── mixer.rs / playback.rs  # Mixer multivoz + crossfade de velocidade
        │   ├── effects.rs / decoder.rs # WSOLA DSP + Symphonia + LRU Cache
        ├── commands/mod.rs             # Comandos Tauri assíncronos + badge dinâmico no ícone
        ├── database/mod.rs             # Persistência SQLite
        ├── devices/mod.rs              # Enumeração de saídas de monitoramento
        ├── downloads/mod.rs            # Gerenciador yt-dlp + ffmpeg
        ├── editor/mod.rs               # Picos, preview e exportação do editor
        ├── library/mod.rs              # Scanner, SHA-256 fingerprint e file watcher
        └── settings/mod.rs             # Schema de AppSettings
```

---

## Instalação e Configuração (Plug & Play)

### Requisitos do Sistema
- **Windows 10 (build 20348+)** ou **Windows 11** (64-bit).
- **`ffmpeg`** no `PATH` *(opcional — necessário apenas para baixar/converter áudios pela aba **Baixar URL**; instale com `winget install Gyan.FFmpeg`)*.

### Configuração em 3 passos
1. Instale e abra o **Vortex Soundpad** (`Vortex Soundpad_1.0.0_x64-setup.exe` ou `vortex-soundpad.exe`).
2. Vá em **Configurações → Integração Direta com Microfone (Capture APO)**, localize o seu microfone físico e clique em **"Ativar neste Microfone (Admin)"** *(confirme o UAC uma única vez)*.
3. Clique em **"Testar Conexão APO"** para confirmar que o Windows carregou a DLL no `audiodg.exe`.
   - *(No Windows 11, se o microfone tiver "Voice Clarity" ativado nas Configurações de Som do Windows, altere **Aprimoramentos de áudio** para **Efeitos Padrão do Dispositivo**.)*
4. Pronto! Continue usando **o seu microfone físico normal** no Discord, jogos, OBS e Gravador de Voz.

> **Para desfazer:** basta clicar em **"Restaurar Original"** no microfone em Configurações — o backup exato do Registro do Windows é restaurado automaticamente.

---

## Dica para Discord (Áudio Limpo sem Abafar)

O Discord aplica filtros de IA feitos para remover tudo o que não parece voz humana. Para músicas, memes e áudio de aplicativos saírem cristalinos no Discord (**Configurações → Voz e Vídeo**):

- **Supressão de Ruído:** mude de `Krisp` para **`Nenhum`** *(principal!)*.
- **Cancelamento de Eco:** **`Desativado`** *(evita que o Discord corte o áudio ao detectar o som do seu fone)*.
- **Controle Automático de Ganho:** **`Desativado`**.
- **Sensibilidade de Entrada:** modo **`Manual`** (arraste a barra um pouco para a esquerda, ex.: `-60 dB` a `-75 dB`).

---

## Atalhos de Teclado

### Soundboard
| Atalho | Ação |
| :--- | :--- |
| `Alt + Shift + S` *(configurável)* | Parar todos os áudios em reprodução (*Stop All*) |
| Atalho individual do som | Reproduzir o som correspondente |

### Editor de Waveform
| Atalho | Ação |
| :--- | :--- |
| `Espaço` | Reproduzir / Pausar prévia a partir da agulha |
| `S` | Dividir (*Split*) o clipe na posição atual da agulha |
| `Delete` / `Backspace` | Excluir o clipe selecionado |
| `Shift + Delete` / `Shift + Backspace` | *Ripple Delete* (excluir e fechar o espaço) |
| `Ctrl + Z` | Desfazer (*Undo*) |
| `Ctrl + Y` ou `Ctrl + Shift + Z` | Refazer (*Redo*) |

---

## Internacionalização (i18n) e Como Adicionar Idiomas

O aplicativo suporta **Português (BR)** (`pt-BR`) e **English (US)** (`en-US`), configurável em **Configurações → Idioma da Interface**.

Para adicionar um novo idioma (ex.: `es-ES`):
1. Crie `src/i18n/locales/es-ES.ts` tipado com `TranslationDictionary`.
2. Adicione `"es-ES"` em `LocaleCode` ([src/i18n/types.ts](./src/i18n/types.ts)).
3. Registre em `SUPPORTED_LOCALES` e `TRANSLATIONS` ([src/i18n/index.ts](./src/i18n/index.ts)).

---

## Desenvolvimento e Build

### Pré-requisitos
- **Node.js** 18+ e **npm**
- **Rust** (`rustup`, `cargo`, `rustc`)
- **Visual Studio C++ Build Tools** (Desktop C++ + Windows 10/11 SDK — necessário tanto para Rust quanto para compilar `vortex_capture_apo.dll`)

### Comandos

```bash
# 1. Instalar dependências do frontend
npm install

# 2. (Opcional) Recompilar a DLL nativa do Capture APO (x64)
powershell -ExecutionPolicy Bypass -File src-tauri/apo/build_apo.ps1

# 3. Rodar o aplicativo desktop completo em modo desenvolvimento
npm run tauri dev

# 4. Rodar testes unitários do motor Rust e ABI do Capture APO
cargo test --manifest-path src-tauri/Cargo.toml

# 5. Gerar executável e instaladores Windows (.exe NSIS e .msi)
npm run tauri build
```

---

## Armazenamento Local e Dados

- **Banco SQLite (biblioteca, coleções e configurações):** `%LOCALAPPDATA%\VortexSoundpad\soundpad.db`
- **DLL Capture APO instalada pelo Windows:** `C:\ProgramData\VortexSoundpad\vortex_capture_apo.dll`

---

## Serviços & Termos de Uso

- **100% Local e Privado:** o Vortex Soundpad não coleta telemetria, não rastreia uso e não envia áudio ou dados pessoais para servidores externos.
- **Componentes locais:**
  - `vortex_capture_apo.dll` (Capture APO nativo em `audiodg.exe`, 100% offline).
  - `WASAPI Process Loopback` (captura de áudio de aplicativos locais sob demanda na aba **App Mic**).
  - `SQLite` local (`%LOCALAPPDATA%\VortexSoundpad\soundpad.db`).
  - `yt-dlp` + `ffmpeg` (acionados apenas quando você solicita download de uma URL pública na aba **Mídia**).
- **Permissões de Administrador:** usadas exclusivamente para instalar ou restaurar o Capture APO no Registro do Windows, totalmente reversível via **"Restaurar Original"**.
- **Responsabilidade:** o software é distribuído *"como está"* (*AS-IS*) sob a **GNU GPL v3.0**; o usuário é responsável pelo conteúdo reproduzido e pelo respeito a direitos autorais ao importar mídia por URL.

---

## Autor e Créditos

Criado e mantido por **Lucas Maia**:

- **Autor:** Lucas Maia
- **Discord:** `yLexter`
- **GitHub:** [github.com/lucasfrmaia/soundpad](https://github.com/lucasfrmaia/soundpad)
- **Versão atual:** `v1.0.0`

---

## Como Contribuir

1. Faça um **Fork** do projeto.
2. Crie uma branch: `git checkout -b feat/minha-funcionalidade`
3. Faça commit das alterações: `git commit -m "feat: adiciona minha funcionalidade"`
4. Envie para o seu fork (`git push origin feat/minha-funcionalidade`) e abra um **Pull Request**.

---

## Licença (GNU GPL v3.0)

Este projeto é software livre licenciado sob a **GNU General Public License v3.0 (GPL-3.0-or-later)**.
Consulte o texto integral no arquivo [LICENSE](./LICENSE).
