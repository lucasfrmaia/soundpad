# Vortex Soundpad — Desktop Audio Studio

**Vortex Soundpad** é um aplicativo **open-source** para **Windows 10/11** desenvolvido com **Tauri 2 + Rust + C++ Capture APO + React 18 + TypeScript + Tailwind CSS**, focado em reprodução de áudio de baixíssima latência, roteamento dual para microfone (**VB-CABLE / `CABLE Input`** e **Capture APO Plug & Play**), captura de áudio por aplicativo (**App Mic**), download direto por URL e edição não-destrutiva de waveform.

> **Criado por:** Lucas Maia • **Discord:** `yLexter` • **Versão:** `1.0.0` • **Licença:** [GNU GPL v3.0](LICENSE)

---

## Principais Recursos

- **Motor Dual de Injeção no Microfone (escolha nas Configurações):**
  - **Modo VB-CABLE (`CABLE Input` → `CABLE Output`) — Máxima Compatibilidade:**
    - Mixa os sons do Soundpad e sua voz física (**Passthrough de Microfone**) diretamente para o `CABLE Input`, chegando limpo no `CABLE Output` do Discord, jogos e gravadores.
    - **Proteção anti-voz duplicada (WASAPI):** detecta automaticamente se o recurso *"Escutar o dispositivo"* do Windows está ativo no microfone físico e pausa o repasse interno para evitar eco/voz duplicada.
    - Funciona **independentemente** de APOs do Windows ou do modo `RAW` do Discord.
  - **Modo Plug & Play (Capture APO Nativo — `vortex_capture_apo.dll`):**
    - Injeta o áudio do Soundpad diretamente no seu **microfone físico real** dentro do Windows Audio Engine (`audiodg.exe`) via memória compartilhada local (`Global\VortexSoundpadApoBusV1`), sem precisar de cabo virtual.
    - Suporta **COM Aggregation**, negociação automática `PCM 16/24-bit → Float32` e instalação/restauração completa em 1 clique (**Ativar neste Microfone (Admin)** / **Restaurar Original** + **Testar Conexão APO**).
    - **100% transparente quando parado:** em repouso, faz cópia direta do microfone sem alterar ganho, equalização ou latência.
- **Volume de Retorno no Fone Independente (`Retorno Fone`):**
  - Controle dedicado no topo da janela (com clique rápido para silenciar) e nas Configurações (0%–200%), alterando **apenas o que você escuta no fone** sem modificar o volume que vai para o microfone.
- **Engine de Áudio DSP em Rust (Multivoz + WSOLA):**
  - Mixer multivoz simultâneo (até 16 vozes) com proteção anti-clipping (*Soft Limiter Tanh*, *Hard Clamp* ou *Auto Normalize*).
  - **Controle de Velocidade WSOLA (0.50x – 2.00x)** preservando o tom natural da voz + **Ganho Individual (0% – 200%)**.
  - Colapso automático de outros cards ao clicar em Play em um novo som.
- **App Mic (WASAPI Process Loopback):**
  - Transmite o áudio de um aplicativo específico aberto no Windows (navegador, Spotify, jogo) direto para o seu microfone (`CABLE Output` ou microfone físico no modo APO), com **Modo Seguro** que encerra a transmissão automaticamente ao sair da aba e alerta de risco de eco para apps de voz.
- **Importador de Mídia por URL (YouTube / Shorts / Instagram Reels):**
  - Extrai o áudio via `yt-dlp` + `FFmpeg`, preenche o título real automaticamente e adiciona direto à biblioteca.
- **Editor de Waveform Não-Destrutivo:**
  - Timeline visual com reprodução ao vivo (`Espaço`), corte na agulha (`S`), remoção normal (`Delete`) ou Ripple (`Shift+Delete`), `Ctrl+Z`/`Ctrl+Y` e exportação (*Substituir Original* ou *Salvar como Novo*).
- **Organização, Metadados, Manual e Transparência:**
  - Biblioteca sincronizada em SQLite local, Coleções, Favoritos, busca instantânea, atalhos globais de teclado, **Modal amplo para Renomear** e **Modal de Informações do Áudio (`i`)** no menu `⋮`.
  - Aba dedicada **Tutorial / Manual** cobrindo ambos os modos e todas as exceções conhecidas do Windows/Discord.
  - Aba dedicada **Sobre & Termos de Uso** na barra lateral esquerda com versão, créditos, componentes locais e privacidade.
  - Interface bilíngue (**Português BR** e **English US**) e temas **Escuro Obsidian**, **Claro** ou **Sistema**.

---

## Como Configurar e Usar

### Opção A — Modo VB-CABLE (`CABLE Input` → `CABLE Output`) — Recomendado p/ Máxima Compatibilidade

1. Baixe e instale o driver gratuito **[VB-CABLE Virtual Audio Device](https://vb-audio.com/Cable/)** (reinicie o PC se o instalador pedir).
2. **Encaminhe seu microfone principal no Windows:**
   - Pressione `Win + R`, digite `mmsys.cpl` e dê Enter → abra a aba **Gravação**.
   - Clique com o botão direito no seu **microfone principal** → **Propriedades** → aba **Escutar**.
   - Marque **"Escutar o dispositivo"** e em **"Reproduzir neste dispositivo"** selecione **`CABLE Input (VB-Audio Virtual Cable)`** → clique em **Aplicar / OK**.
3. Abra o **Vortex Soundpad** → **Configurações → Áudio & Microfone**:
   - Selecione **Cabo Virtual (VB-CABLE)** e confirme **`CABLE Input (VB-Audio Virtual Cable)`** como saída.
   - *(O Vortex detecta automaticamente que "Escutar o dispositivo" está ativo no Windows e pausa o repasse interno para que sua voz nunca saia duplicada).*
   - Ative **Ouvir os sons no meu fone** e selecione seu fone de ouvido.
4. No **Discord**, jogos ou gravadores, selecione **`CABLE Output (VB-Audio Virtual Cable)`** como **Dispositivo de Entrada**.

### Opção B — Modo Plug & Play (Capture APO — Sem Cabo Virtual)

1. Abra o **Vortex Soundpad** → **Configurações** → **Modo de Áudio & Integração com Microfone**:
   - Selecione **Modo Plug & Play (Capture APO)**.
   - Escolha seu microfone físico real e clique em **Ativar neste Microfone (Admin)** (aceite o UAC uma única vez — o serviço `Audiosrv` será reiniciado automaticamente).
   - Clique em **Testar Conexão APO** para validar a comunicação ao vivo com o `audiodg.exe`.
2. Mantenha o seu **microfone físico normal** selecionado no Discord, jogos e gravadores.
3. No **Discord** (obrigatório no modo Capture APO): desative **"Ignorar processamento de entrada de áudio do sistema"** e reinicie o Discord completamente (veja abaixo).

### Configuração Recomendada no Discord (`Configurações → Voz e Vídeo`)

| Opção no Discord | Valor Recomendado | Motivo |
| :--- | :--- | :--- |
| **Dispositivo de Entrada** | `CABLE Output` (modo VB-CABLE) ou Microfone Físico (modo APO) | Recebe sua voz + sons do Vortex |
| **Ignorar processamento de entrada de áudio do sistema** | **DESATIVADO** *(obrigatório no modo APO)* | Quando ligado, o Discord usa modo `RAW` e pula APOs do Windows. **Reinicie o Discord completamente** após mudar! |
| **Subsistema de Áudio** *(se visível)* | **Padrão (Standard)** | Evita bloqueio de pipeline de áudio |
| **Supressão de Ruído (Krisp)** | **Nenhum / Desativado** | Evita abafar ou apagar músicas e efeitos sonoros |
| **Cancelamento de Eco** | **Desativado** | Evita cortar o soundpad |
| **Controle Automático de Ganho** | **Desativado** | Evita oscilações bruscas de volume |
| **Sensibilidade de Entrada** | **Manual** (desative automático e arraste para a esquerda, ex.: `-65 dB`) | Evita cortar sons baixos ou tocados sem você falar |

---

## Exceções Conhecidas e Solução de Problemas

### 1. Funciona no Gravador de Som do Windows, mas NÃO sai nada no Discord (Modo Capture APO)
- **Causa:** O Discord ativa por padrão **"Ignorar processamento de entrada de áudio do sistema"** (*Bypass System Audio Input Processing*), abrindo o microfone em **modo RAW** (`AUDCLNT_STREAMOPTIONS_RAW`). Por especificação do Windows, streams `RAW` ignoram todos os SFX APOs de captura.
- **Solução:**
  1. Em `Discord → Configurações → Voz e Vídeo → Avançado`, **desative** *"Ignorar processamento de entrada de áudio do sistema"*.
  2. **Feche o Discord completamente** (clique com o botão direito no ícone perto do relógio → **Sair do Discord**) e abra novamente.
  3. **Alternativa:** alterne para o **Modo VB-CABLE (`CABLE Input`)**, que funciona normalmente mesmo com essa opção ativada no Discord.

### 2. Capture APO não responde ao teste / Windows 11 com `Voice Clarity` ou `Aprimoramentos Desativados`
- **Causa:** No Windows 11, se **Aprimoramentos de áudio** estiver em `Desativado` ou `Voice Clarity`, o Windows não carrega o `vortex_capture_apo.dll` dentro do `audiodg.exe`.
- **Solução:** Vá em `Configurações do Windows → Sistema → Som → Entrada → [Seu Microfone] → Aprimoramentos de áudio` e selecione **"Efeitos Padrão do Dispositivo"**. *(Isso não altera a qualidade nem adiciona latência à sua voz: quando nenhum som está tocando, o APO apenas repassa o sinal cru do microfone).* Se o driver da placa-mãe impedir essa alteração, use o **Modo VB-CABLE**.

### 3. Voz duplicada ou com eco nas chamadas (Modo VB-CABLE)
- **Causa:** A opção **"Escutar o dispositivo"** do Windows (`Win + R` → `mmsys.cpl` → aba **Gravação** → `[Seu Microfone]` → **Propriedades** → aba **Escutar**) está ativada ao mesmo tempo que o repasse interno do Vortex.
- **Solução:** O Vortex detecta esse conflito automaticamente e pausa seu repasse interno para proteger você. Para a configuração mais limpa e sem eco, desmarque **"Escutar o dispositivo"** no Windows e utilize apenas o **Passthrough de Microfone** dentro do Vortex.

### 4. Áudio do Soundpad sai abafado, picotando ou falhando no Discord
- **Causa:** Os filtros de voz do Discord (**Krisp**, **Cancelamento de Eco**, **Controle Automático de Ganho**) ou a **Detecção Automática de Sensibilidade** interpretam músicas/memes como ruído de fundo.
- **Solução:** Desative os filtros de voz no Discord e ajuste a sensibilidade de entrada manualmente.

### 5. Algum jogo ou programa bloqueia o microfone (Modo Exclusivo do Windows)
- **Causa:** Alguns aplicativos solicitam controle exclusivo do microfone via WASAPI, impedindo o compartilhamento com APOs.
- **Solução:** Pressione `Win + R`, digite `mmsys.cpl`, vá em **Gravação → [Seu Microfone] → Propriedades → Avançado** e desmarque *"Permitir que aplicativos assumam controle exclusivo deste dispositivo"*.

---

## Arquitetura do Projeto

```text
Soundpad/
├── src/                                  # Frontend React 18 + TypeScript + Tailwind CSS
│   ├── app/App.tsx                       # Shell principal, retorno no fone, barra superior e roteamento
│   ├── components/                       # Sidebar, LibraryHeader, Modais (Info, Renomear, Atalhos, etc.)
│   ├── features/
│   │   ├── library/                      # Grid/Lista de sons, coleção, volume/velocidade WSOLA
│   │   ├── bridge/                       # App Mic (WASAPI Process Loopback + alerta de eco)
│   │   ├── downloads/                    # Extrator YouTube / Shorts / Instagram Reels
│   │   ├── editor/                       # Editor visual de Waveform não-destrutivo
│   │   ├── tutorial/TutorialView.tsx     # Manual completo (VB-CABLE, Capture APO e Exceções)
│   │   ├── about/AboutTermsView.tsx      # Aba dedicada de Sobre, Créditos e Termos de Uso
│   │   └── settings/SettingsView.tsx     # Seletor Dual Mode (VB-CABLE / Capture APO), mixer, idioma, tema
│   ├── i18n/locales/                     # Traduções pt-BR e en-US
│   └── services/soundpadApi.ts           # Bridge tipada com comandos Tauri
└── src-tauri/                            # Backend Rust (Tauri 2) + Capture APO C++
    ├── apo/                              # Fonte C++ COM (vortex_capture_apo.cpp/.def) + build_apo.ps1
    ├── resources/bin/                    # vortex_capture_apo.dll compilada (x64)
    └── src/
        ├── audio/                        # engine.rs, output.rs (VB-CABLE + APO), apo_bridge.rs, apo_installer.rs, app_capture.rs, wsola.rs, editor.rs
        ├── devices/                      # Enumeração WASAPI, detecção VB-CABLE e detector anti-duplicação
        ├── media/                        # Integração yt-dlp + FFmpeg
        ├── storage/                      # Persistência SQLite local
        └── commands/                     # Comandos IPC expostos ao frontend
```

---

## Serviços Locais, Privacidade & Termos de Uso

- **100% Local e Offline:** Toda a biblioteca, configurações e mixagem de áudio rodam exclusivamente no seu computador (`%LOCALAPPDATA%\VortexSoundpad`).
- **Zero Telemetria:** O Vortex Soundpad não coleta métricas, não rastreia uso e não envia áudio ou dados pessoais para servidores externos.
- **Componentes Externos Opcionais:** `VB-CABLE` (opcional, para modo cabo virtual) e `yt-dlp` + `FFmpeg` (acionados apenas quando você baixa uma URL na aba Mídia).
- **Permissões de Administrador:** Solicitadas somente quando você escolhe instalar ou restaurar o Capture APO no Registro do Windows — 100% reversível clicando em **Restaurar Original**.
- **Responsabilidade do Usuário:** O usuário é inteiramente responsável pelos áudios reproduzidos em chamadas/jogos e por respeitar direitos autorais ao usar o importador de mídia.

---

## Como Compilar do Código-Fonte (Windows 10/11)

### Pré-requisitos
- **Node.js 18+** e **npm**
- **Rust (stable)** + Cargo (`rustup`)
- **Visual Studio Build Tools / Visual Studio C++ (x64)** *(apenas se quiser recompilar `vortex_capture_apo.dll`)*

### Comandos
```powershell
# 1. Instalar dependências do frontend
npm install

# 2. (Opcional) Recompilar a DLL nativa do Capture APO (C++ x64)
powershell -ExecutionPolicy Bypass -File .\src-tauri\apo\build_apo.ps1

# 3. Rodar em modo desenvolvimento
npm run tauri dev

# 4. Gerar executável e instaladores de produção (.exe / .msi / NSIS setup)
npm run tauri build
```

Os artefatos gerados ficam em:
- `src-tauri/target/release/vortex-soundpad.exe`
- `src-tauri/target/release/bundle/nsis/Vortex Soundpad_1.0.0_x64-setup.exe`
- `src-tauri/target/release/bundle/msi/Vortex Soundpad_1.0.0_x64_en-US.msi`

---

## Créditos & Licença

- **Autor / Criador:** Lucas Maia
- **Discord:** `yLexter`
- **Repositório:** [github.com/lucasfrmaia/soundpad](https://github.com/lucasfrmaia/soundpad)
- **Licença:** Distribuído sob a licença **GNU General Public License v3.0 (GPL-3.0-or-later)** — veja o arquivo [LICENSE](LICENSE).
