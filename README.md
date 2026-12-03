# Vortex Soundpad — Desktop Audio Studio

<p align="center">
  <strong>Soundpad open-source de alta performance para Windows 10/11</strong><br/>
  Construído com <strong>Rust + Tauri 2</strong> no backend e <strong>React 18 + TypeScript + Tailwind CSS</strong> no frontend.
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GPL v3" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20(x64)-0078D6?logo=windows&logoColor=white" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/Tauri-2.x-FFC131?logo=tauri&logoColor=black" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-2021-DEA584?logo=rust&logoColor=black" alt="Rust" />
  <img src="https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
</p>

---

O **Vortex Soundpad** é um estúdio desktop completo de soundboard projetado para chamadas no **Discord**, jogos online, gravações e transmissões ao vivo. Ele combina um motor de áudio nativo em **Rust** de baixa latência com roteamento integrado para **VB-CABLE**, captura nativa de áudio por aplicativo via **WASAPI Process Loopback**, alteração de velocidade preservando o tom da voz (**WSOLA DSP**), editor não-destrutivo de waveform em tempo real, importador de áudio por URL (**YouTube / Instagram Reels** com `yt-dlp` embutido) e suporte multilíngue extensível.

---

## Sumário

- [Principais Funcionalidades](#principais-funcionalidades)
- [Arquitetura do Fluxo de Áudio](#arquitetura-do-fluxo-de-áudio)
- [Stack Tecnológica](#stack-tecnológica)
- [Estrutura do Projeto](#estrutura-do-projeto)
- [Instalação e Uso (Usuário Final)](#instalação-e-uso-usuário-final)
- [Como Configurar com VB-CABLE e Discord](#como-configurar-com-vb-cable-e-discord)
- [Atalhos de Teclado](#atalhos-de-teclado)
- [Internacionalização (i18n) e Como Adicionar Idiomas](#internacionalização-i18n-e-como-adicionar-idiomas)
- [Desenvolvimento e Build](#desenvolvimento-e-build)
- [Armazenamento Local e Dados](#armazenamento-local-e-dados)
- [Solução de Problemas (Troubleshooting)](#solução-de-problemas-troubleshooting)
- [Como Contribuir](#como-contribuir)
- [Licença (GNU GPL v3.0)](#licença-gnu-gpl-v30)

---

## Principais Funcionalidades

### 1. Soundboard & Biblioteca Inteligente
- **Formatos suportados nativamente** (via `Symphonia`): `MP3`, `WAV`, `FLAC`, `OGG` e `M4A/AAC`.
- **Sincronização em tempo real (`notify`)**: monitora a pasta da biblioteca e reconcilia arquivos adicionados, removidos ou renomeados usando fingerprint parcial **SHA-256**, preservando favoritos, coleções, volume, velocidade e ordem personalizada.
- **Leitura instantânea em SQLite**: listagem sem travamentos mesmo com bibliotecas sincronizadas em pastas como OneDrive.
- **Organização completa**:
  - **Coleções personalizadas** na barra lateral com contagem de sons.
  - **Favoritos** com filtro rápido.
  - **Busca em tempo real** insensível a maiúsculas e acentos (*case-insensitive* & *accent-insensitive*).
  - **Modos de ordenação** (incluindo **Ordem Personalizada com Drag-and-Drop** via `@dnd-kit`).
  - **Visualização em Grade ou Lista** e revelação direta do arquivo selecionado no **Windows Explorer** (`/select`).
- **Interface Dark Obsidian + Electric Lime**: cards modernos com gaveta expansível para ajustes rápidos de volume e velocidade diretamente no som.

### 2. Motor de Áudio Nativo & DSP em Rust
- **Mixagem multivoz de baixa latência** construída sobre `cpal` + `Symphonia`, com suporte aos formatos `F32`, `I16`, `I32` e `U16` e reamostragem linear automática quando o dispositivo de monitoramento opera em taxa de amostragem diferente.
- **Controle simétrico de Volume (`0%` a `200%`, passo de `1%`)**: o valor neutro `100%` fica exatamente no centro da barra.
- **Controle simétrico de Velocidade (`0.50x` a `2.00x`) com WSOLA DSP**:
  - Utiliza **WSOLA (Waveform Similarity Overlap-Add)** com correlação cruzada normalizada para alterar a velocidade **preservando o pitch original** (sem efeito "esquilo" ou voz grossa artificial).
  - Escala simétrica com `1.00x` exatamente no centro da barra.
  - Troca de velocidade ao vivo com **crossfade suave de 16 ms** e coalescência de gerações para evitar estalos (*pops/clicks*) ao arrastar o controle.
- **Proteção contra Clipping configurável**:
  - *Soft-Knee Limiter (`tanh`)*
  - *Hard Clamp*
  - *Auto-Gain Normalization*
- **Persistência independente**: escolha separadamente nas Configurações se o **Volume** e a **Velocidade** individuais de cada som devem ser salvos permanentemente ou restaurados para `100%` / `1.00x` após a reprodução.

### 3. Roteamento VB-CABLE, Repasse de Microfone e Monitoramento Local
- **Detecção automática de `CABLE Input (VB-Audio Virtual Cable)`** como saída principal.
- **Repasse do Microfone Físico (*Mic Passthrough*)**: captura sua voz em tempo real e mistura junto aos sons do Soundpad no `CABLE Input`, permitindo falar normalmente enquanto toca áudios no Discord/jogos — **sem eco nos seus fones**.
- **Monitoramento Local separado**: duplica apenas o áudio do Soundpad para o seu fone de ouvido/caixa de som (excluindo sua própria voz e o áudio do App Mic para evitar retorno duplicado).
- **Carregamento suave nas Configurações**: enumeração assíncrona dos dispositivos de áudio fora da thread principal com placeholders animados (*skeletons*).

### 4. App Mic — Áudio de Qualquer Aplicativo no Microfone
- Utiliza a API nativa do Windows 10/11 **WASAPI Process Loopback** (`ActivateAudioInterfaceAsync` com `PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE`) para capturar isoladamente o áudio de um único programa (ex.: **Chrome, Opera, Edge, Firefox, Spotify, VLC, jogos**) — incluindo árvores multiprocesso de navegadores.
- **Injeção exclusiva no microfone virtual (`CABLE Input`)**: seus amigos ouvem o áudio do aplicativo sem gerar som duplicado no seu próprio fone.
- **Segurança anti-esquecimento**:
  - Desativa **imediatamente** ao sair da aba **App Mic** ou ao fechar o programa.
  - **Indicadores visuais ao vivo**: selo pulsante vermelho na barra lateral, barra superior de status, medidor VU em tempo real e **badge vermelho dinâmico desenhado no ícone da janela / barra de tarefas do Windows** + título `[MIC AO VIVO: ...]`.
- **Controle de volume dedicado (`0%` a `200%`)** para o aplicativo capturado.

### 5. Editor de Waveform Não-Destrutivo com Preview em Tempo Real
- **Waveform real multi-resolução** (`128`, `1024`, `4096` buckets) renderizada em **Canvas 2D**.
- **Reprodução em tempo real a partir da agulha (*playhead*)**: acompanhe visualmente o áudio tocando a **60 FPS** com barra de progresso iluminada e marcador de tempo flutuante, podendo clicar em qualquer ponto para pular durante a reprodução.
- **Edição não-destrutiva na timeline**:
  - Divisão precisa no cursor (**`S`**).
  - Reorganização/movimentação livre de múltiplos clipes.
  - Exclusão de clipe (**`Delete`**) e *Ripple Delete* (**`Shift + Delete`**, fechando o espaço automaticamente).
  - Histórico completo de **Desfazer / Refazer** (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`).
  - **Exportação flexível**: salve como um **novo arquivo** na biblioteca ou **substitua o original** de forma segura (invalidando o cache de áudio automaticamente).

### 6. Importador de Mídia por URL (`yt-dlp` embutido + `ffmpeg`)
- Baixe áudios diretamente de links do **YouTube**, **Instagram Reels** e demais plataformas suportadas pelo `yt-dlp`.
- **Nome automático do vídeo**: busca automaticamente o título real do vídeo para nomear o arquivo (com opção de editar antes de baixar).
- **Escolha da pasta de destino**: selecione qualquer pasta ou salve diretamente na pasta da biblioteca do Soundpad.
- **Conversão automática** para `MP3`, `WAV` ou `OGG` com progresso em tempo real e botão de cancelamento.
- **`yt-dlp.exe` já empacotado no instalador** (`src-tauri/resources/bin/yt-dlp.exe`), com opção de instalação/atualização em 1 clique caso necessário.

### 7. Internacionalização (i18n) Extensível
- Interface 100% traduzida em **Português (BR)** e **English (US)**.
- Troca instantânea nas **Configurações** com persistência automática no banco SQLite.
- Arquitetura tipada em TypeScript para facilitar a adição de novos idiomas com verificação de chaves em tempo de compilação.

---

## Arquitetura do Fluxo de Áudio

```mermaid
flowchart LR
    subgraph Fontes["Fontes de Áudio"]
        SP["Soundboard / Editor<br/>(Symphonia + WSOLA DSP)"]
        MIC["Microfone Físico<br/>(Mic Passthrough)"]
        APP["App Mic<br/>(WASAPI Process Loopback)"]
    end

    subgraph Engine["Vortex Audio Engine (Rust / CPAL)"]
        MIX["AudioMixer<br/>(Multivoz + Master Volume + Limiter)"]
        MONQ["Monitor Queue<br/>(Lock-free + Resampler)"]
        OUTMIX["Mixagem Final<br/>(Soft Limiter)"]
    end

    subgraph Dispositivos["Dispositivos Windows"]
        PHONE["Fones / Alto-falantes<br/>(Monitoramento Local)"]
        VBCIN["CABLE Input<br/>(VB-Audio Virtual Cable)"]
        VBCOUT["CABLE Output<br/>(Microfone Virtual)"]
        DISCORD["Discord / Jogos / OBS"]
    end

    SP --> MIX
    MIX --> MONQ --> PHONE
    MIX --> OUTMIX
    MIC --> OUTMIX
    APP --> OUTMIX
    OUTMIX --> VBCIN --> VBCOUT --> DISCORD
```

> **Por que não há eco nos seus fones?**
> O `Monitor Queue` recebe **apenas** o áudio dos cards do Soundboard/Editor — a sua voz (`Mic Passthrough`) e o áudio do `App Mic` vão **exclusivamente** para o `CABLE Input`.

---

## Stack Tecnológica

| Camada | Tecnologias |
| :--- | :--- |
| **Desktop Runtime** | [Tauri 2](https://v2.tauri.app/) (`tauri`, `plugin-dialog`, `plugin-fs`, `plugin-shell`, `plugin-global-shortcut`) |
| **Backend & DSP** | **Rust** (Edition 2021), `cpal` (WASAPI), `symphonia`, `hound`, `windows` (`0.54` Win32/WASAPI), `parking_lot`, `crossbeam-channel` |
| **Persistência & FS** | `rusqlite` (SQLite bundled), `notify` (file watcher), `sha2`, `trash` (lixeira segura do Windows) |
| **Frontend** | **React 18**, **TypeScript 5.6**, **Vite 5**, **Tailwind CSS 3**, `lucide-react` |
| **Estado & UI** | `zustand`, `@tanstack/react-query`, `@tanstack/react-virtual`, `@dnd-kit/core`, `@dnd-kit/sortable` |
| **Mídia Externa** | `yt-dlp` (embutido nos recursos do bundle) + `ffmpeg` |

---

## Estrutura do Projeto

```text
Soundpad/
├── LICENSE                          # Licença GNU General Public License v3.0
├── README.md                        # Documentação completa do projeto
├── package.json                     # Dependências e scripts Frontend / Tauri
├── tailwind.config.js               # Tema Dark Obsidian + Electric Lime
├── vite.config.ts                   # Configuração do bundler Vite
├── src/                             # Frontend (React + TypeScript)
│   ├── app/
│   │   └── App.tsx                  # Shell principal, navegação e sincronização de idioma/status
│   ├── components/
│   │   ├── audio/                   # SoundCard.tsx, OnboardingModal.tsx
│   │   ├── layout/                  # Sidebar.tsx, LibraryHeader.tsx
│   │   ├── ui/                      # ConfirmDialog.tsx
│   │   └── waveform/                # WaveformCanvas.tsx (Canvas 2D + playhead 60 FPS)
│   ├── features/
│   │   ├── library/                 # LibraryView.tsx (Soundboard, busca, coleções, DnD)
│   │   ├── bridge/                  # AppAudioBridgeView.tsx (App Mic + VU meter)
│   │   ├── downloads/               # MediaDownloaderView.tsx (YouTube / Instagram)
│   │   ├── editor/                  # WaveformEditorView.tsx (Editor não-destrutivo)
│   │   └── settings/                # SettingsView.tsx (Dispositivos, VB-CABLE, Idioma)
│   ├── hooks/
│   │   └── useGlobalShortcuts.ts    # Sincronização com engine Rust + atalhos de teclado
│   ├── i18n/                        # Sistema de internacionalização tipado
│   │   ├── index.ts                 # Registro de idiomas e hook useI18n()
│   │   ├── types.ts                 # LocaleCode, TranslationKey, TranslationDictionary
│   │   └── locales/                 # pt-BR.ts, en-US.ts
│   ├── services/soundpadApi.ts      # Wrapper tipado dos comandos invoke() do Tauri
│   ├── stores/useSoundpadStore.ts   # Estado global da UI (Zustand)
│   └── types/soundpad.ts            # Interfaces TypeScript sincronizadas com Rust
└── src-tauri/                       # Backend nativo (Rust + Tauri 2)
    ├── Cargo.toml                   # Crates Rust e metadados do pacote
    ├── tauri.conf.json              # Configuração da janela, CSP e bundle/recursos
    ├── resources/bin/yt-dlp.exe     # Binário yt-dlp empacotado com o instalador
    └── src/
        ├── lib.rs / main.rs         # Inicialização do Tauri, AppState e comandos
        ├── audio/
        │   ├── engine.rs            # AudioEngine, thread de hardware e controle de streams
        │   ├── output.rs            # Streams CPAL (saída principal, monitor local e mic)
        │   ├── mixer.rs             # AudioMixer multivoz + clipping protection
        │   ├── playback.rs          # ActiveVoice, fade-out suave e crossfade de velocidade
        │   ├── effects.rs           # WSOLA pitch-preserving time-stretch + limiters
        │   ├── decoder.rs           # Decodificação Symphonia + cache LRU em memória
        │   └── app_capture.rs       # Captura WASAPI Process Loopback por aplicativo
        ├── commands/mod.rs          # Comandos Tauri assíncronos + badge dinâmico no ícone
        ├── database/mod.rs          # Persistência SQLite (sons, coleções, settings)
        ├── devices/mod.rs           # Enumeração de dispositivos e diagnóstico VB-CABLE
        ├── downloads/mod.rs         # Gerenciador yt-dlp + ffmpeg com progresso/cancelamento
        ├── editor/mod.rs            # Geração de picos, preview e exportação WAV/MP3
        ├── library/mod.rs           # Scanner de pasta, SHA-256 fingerprint e file watcher
        ├── settings/mod.rs          # Schema de AppSettings e valores padrão
        └── errors/mod.rs            # Tipos de erro unificados (AppError)
```

---

## Instalação e Uso (Usuário Final)

### Requisitos do Sistema
- **Windows 10 (build 20348+)** ou **Windows 11** (64-bit) — necessário para a captura por aplicativo (*WASAPI Process Loopback*).
- **VB-CABLE Virtual Audio Device** (gratuito, disponível em [vb-audio.com/Cable](https://vb-audio.com/Cable/)) para rotear o áudio ao microfone virtual.
- **`ffmpeg`** no `PATH` do Windows (opcional — necessário apenas se você quiser baixar/converter áudios pela aba **Baixar URL**; pode ser instalado facilmente via `winget install Gyan.FFmpeg`).
  - O **`yt-dlp.exe`** já vem embutido automaticamente no instalador!

### Instaladores Gerados
Após o build de produção, os arquivos ficam disponíveis em `src-tauri/target/release/`:
- **Instalador Windows NSIS (`.exe`)**: `src-tauri/target/release/bundle/nsis/Vortex Soundpad_1.0.0_x64-setup.exe`
- **Instalador Windows MSI (`.msi`)**: `src-tauri/target/release/bundle/msi/Vortex Soundpad_1.0.0_x64_en-US.msi`
- **Executável portátil**: `src-tauri/target/release/vortex-soundpad.exe`

---

## Como Configurar com VB-CABLE e Discord

1. **Instale o VB-CABLE**: baixe e instale o driver gratuito em [vb-audio.com/Cable](https://vb-audio.com/Cable/) (reinicie o PC após a instalação se solicitado).
2. **Configure o Vortex Soundpad** (*Configurações → Áudio & VB-CABLE*):
   - **Dispositivo de Saída Principal**: selecione `CABLE Input (VB-Audio Virtual Cable)`.
   - **Repassar Microfone Físico (*Mic Passthrough*)**: mantenha **ativado** e selecione o seu microfone físico real (ex.: *Microfone USB* ou *High Definition Audio*) para continuar falando normalmente na call.
   - **Monitoramento Local**: mantenha **ativado** e selecione seus fones de ouvido/alto-falantes para ouvir os áudios que você dispara.
3. **Configure o Discord (ou jogo / OBS)**:
   - Vá em **Configurações de Usuário → Voz e Vídeo**.
   - Em **Dispositivo de Entrada**, selecione **`CABLE Output (VB-Audio Virtual Cable)`**.
   - Em **Dispositivo de Saída**, mantenha normalmente os seus **fones de ouvido**.
   - *(Dica)*: se seus sons parecerem cortados no Discord, reduza ou desative o *Supressor de Ruído (Krisp)* / *Cancelamento de Eco* no Discord para que músicas e efeitos saiam limpos.

---

## Atalhos de Teclado

### Soundboard (com a janela em foco)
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
| `Shift + Delete` / `Shift + Backspace` | *Ripple Delete* (excluir o clipe e fechar o espaço) |
| `Ctrl + Z` | Desfazer (*Undo*) |
| `Ctrl + Y` ou `Ctrl + Shift + Z` | Refazer (*Redo*) |

---

## Internacionalização (i18n) e Como Adicionar Idiomas

O Vortex Soundpad possui suporte nativo a **Português (BR)** (`pt-BR`) e **English (US)** (`en-US`), configurável em **Configurações → Idioma / Language**.

Para adicionar um novo idioma (por exemplo, **Español `es-ES`**):

1. Crie o arquivo `src/i18n/locales/es-ES.ts` exportando um objeto tipado com `TranslationDictionary` (baseado em `src/i18n/locales/pt-BR.ts` ou `en-US.ts`). O TypeScript garantirá que nenhuma chave de tradução fique faltando.
2. Adicione `"es-ES"` ao union type `LocaleCode` em `src/i18n/types.ts`.
3. Registre o novo idioma em `SUPPORTED_LOCALES` e `TRANSLATIONS` em `src/i18n/index.ts`.

O novo idioma aparecerá automaticamente no seletor das Configurações e será persistido no SQLite.

---

## Desenvolvimento e Build

### Pré-requisitos
- **Node.js** 18+ e **npm**
- **Rust** (`rustup`, `cargo`, `rustc`) — [rustup.rs](https://rustup.rs/)
- **Visual Studio C++ Build Tools** (carga de trabalho *Desenvolvimento para desktop com C++* + Windows SDK)
- **WebView2 Runtime** (já incluso no Windows 10/11)

### Comandos

```bash
# 1. Clonar o repositório
git clone <url-do-repositorio>
cd Soundpad

# 2. Instalar dependências do frontend
npm install

# 3. Rodar apenas o frontend Vite (com fallback WebAudio para testes de UI)
npm run dev

# 4. Rodar o aplicativo desktop completo (Tauri 2 + Backend Rust)
npm run tauri dev

# 5. Validar TypeScript e gerar bundle de produção do frontend
npm run build

# 6. Gerar executável e instaladores Windows (.exe NSIS e .msi)
npm run tauri build
```

> **Nota sobre `yt-dlp.exe` no build:** o arquivo `src-tauri/tauri.conf.json` empacota `src-tauri/resources/bin/yt-dlp.exe`. Certifique-se de que o binário oficial do `yt-dlp.exe` esteja presente nesse caminho ao rodar `npm run tauri build`.

---

## Armazenamento Local e Dados

Todos os metadados da biblioteca, coleções, favoritos, atalhos, preferências de volume/velocidade e configurações do app são salvos localmente em SQLite:

```text
%LOCALAPPDATA%\VortexSoundpad\soundpad.db
```

Os arquivos de áudio permanecem intactos na pasta escolhida por você no seu computador — o Vortex não move nem modifica seus arquivos originais (exceto se você escolher explicitamente **Substituir original** ao exportar no Editor de Waveform).

---

## Solução de Problemas (Troubleshooting)

### 1. Meus amigos estão ouvindo minha voz duplicada / com eco no Discord
Existem duas causas mais comuns:
- **Conflito com "Escutar o dispositivo" do Windows**: se o seu microfone físico estiver com a opção *"Escutar o dispositivo"* ativada no Painel de Som do Windows enviando para `CABLE Input`, e o **Repasse de Microfone (*Mic Passthrough*)** do Vortex também estiver ligado, sua voz será enviada **duas vezes** com atraso diferente.
  - **Solução**: desmarque **"Escutar o dispositivo"** nas propriedades do seu microfone no Windows (*`mmsys.cpl` → Gravação → seu Microfone → Propriedades → Escutar*) **OU** desative o *Mic Passthrough* nas Configurações do Vortex (mantenha apenas um dos dois ativo).
- **Capturar o próprio Discord no App Mic**: não selecione o aplicativo **Discord** (ou Teams/Zoom) no **App Mic**, pois isso captura o áudio da chamada (a voz dos seus amigos) e o envia de volta para o seu microfone, criando eco/loop.

### 2. O som não sai no microfone / gravador
- Verifique em **Configurações** se a saída principal está definida como **`CABLE Input (VB-Audio Virtual Cable)`**.
- Verifique no **Discord / Windows / OBS** se o microfone selecionado é **`CABLE Output (VB-Audio Virtual Cable)`**.

### 3. Erro de `ffmpeg` ao baixar áudios por URL
- Instale o `ffmpeg` no Windows executando no terminal:
  ```powershell
  winget install Gyan.FFmpeg
  ```
- Reinicie o Vortex Soundpad para que ele detecte o `ffmpeg` no `PATH`.

---

## Como Contribuir

Contribuições são muito bem-vindas! Se quiser reportar bugs, sugerir funcionalidades ou enviar melhorias (como novos idiomas ou efeitos DSP):

1. Faça um **Fork** do projeto.
2. Crie uma branch para sua feature ou correção:
   ```bash
   git checkout -b feat/minha-funcionalidade
   ```
3. Faça commit das suas alterações:
   ```bash
   git commit -m "feat: adiciona minha funcionalidade"
   ```
4. Envie para o seu fork (`git push origin feat/minha-funcionalidade`) e abra um **Pull Request**.

---

## Licença (GNU GPL v3.0)

Este projeto é software livre licenciado sob a **GNU General Public License v3.0 (GPL-3.0-or-later)**.

Isso significa que você tem a liberdade de:
- **Usar** o software para qualquer finalidade;
- **Estudar** como o programa funciona e adaptá-lo às suas necessidades;
- **Redistribuir** cópias do programa;
- **Modificar e melhorar** o programa e distribuir suas versões modificadas, desde que elas também sejam disponibilizadas sob a mesma licença **GPL v3.0** com acesso ao código-fonte correspondente.

Consulte o texto integral da licença no arquivo [LICENSE](./LICENSE).
