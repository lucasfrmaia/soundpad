<div align="center">

# Vortex Soundpad

**Soundpad gratuito e open-source para Windows 10/11 — toque áudios no seu microfone em tempo real no Discord, jogos e chamadas, sem pagar por isso.**

<p>
  <strong>🇧🇷 Português (Brasil)</strong> &nbsp;•&nbsp;
  <a href="README.en.md">🇺🇸 English</a>
</p>

<p>
  <a href="https://github.com/lucasfrmaia/soundpad/releases/latest">
    <img src="https://img.shields.io/github/v/release/lucasfrmaia/soundpad?label=Download&color=a3e635&style=for-the-badge" alt="Última versão" />
  </a>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(x64)-0078D6?style=for-the-badge&logo=windows" alt="Windows 10/11" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/Licen%C3%A7a-GPL--3.0-22c55e?style=for-the-badge" alt="Licença GPL-3.0" />
  </a>
</p>

<br />

<img src="preview-interface.png" alt="Interface do Vortex Soundpad" width="880" />

</div>

---

## O que é o Vortex Soundpad?

O **Vortex Soundpad** nasceu para ser uma alternativa leve, moderna e 100% gratuita aos soundpads pagos do Windows. Ele mistura seus áudios com a sua voz em baixíssima latência e traz ferramentas que normalmente exigiriam vários programas separados:

- **Dois modos de microfone:** funciona tanto com **VB-CABLE** (máxima compatibilidade) quanto via **Capture APO nativo** (injeta o áudio direto no seu microfone físico, sem cabo virtual).
- **Retorno no fone independente (`0% – 200%`):** ouça o que está tocando no seu próprio fone, onde `100%` equivale ao volume normal enviado ao microfone — você pode abaixar ou amplificar até `200%` sem mudar o volume para quem está na call.
- **Velocidade sem distorcer o tom:** altere a velocidade de `0.10x` até `2.00x` em tempo real com preservação de pitch (WSOLA), além de volume individual e proteção contra som estourado.
- **Atalhos globais e bandeja do sistema:** dispare áudios ou pare tudo com atalhos de teclado mesmo dentro de jogos ou com o app minimizado perto do relógio.
- **App Mic (Loopback por aplicativo):** transmita o som de um único programa aberto (navegador, Spotify, jogo) direto para o seu microfone, com desligamento automático ao sair da aba para evitar vazamentos.
- **Baixar direto de links:** cole links do YouTube, Shorts ou Instagram Reels e importe o áudio pronto para a sua biblioteca (`yt-dlp` + `FFmpeg`).
- **Editor de áudio integrado:** corte, divida, faça preview apenas no seu fone e salve sem destruir o arquivo original.
- **Atualizações automáticas:** sempre que sai uma versão nova, o app baixa e instala sozinho.
- **Bilíngue e com temas:** interface em Português (BR) e Inglês (US), com tema escuro, claro ou seguindo o Windows.

---

## Instalação rápida

1. Acesse a página de **[Releases](https://github.com/lucasfrmaia/soundpad/releases/latest)** e baixe o instalador `Vortex.Soundpad_*_x64-setup.exe`.
2. Execute o instalador e abra o **Vortex Soundpad**.
3. Escolha a pasta onde quer guardar seus áudios (ou carregue o pacote inicial) e selecione como quer enviar o som para o microfone abaixo.

> **Privacidade:** tudo roda localmente no seu PC (`%LOCALAPPDATA%\VortexSoundpad`). O app não coleta telemetria, não rastreia uso e não envia nenhum áudio para fora.

---

## Como configurar o microfone

Você pode escolher o modo que funcionar melhor no seu PC em **Ajustes → Áudio**:

### Opção 1 — Modo VB-CABLE (mais estável e compatível)

Ideal se você quer algo que funcione de primeira no Discord, jogos e gravadores sem depender de filtros do Windows.

1. Instale o driver gratuito **[VB-CABLE Virtual Audio Device](https://vb-audio.com/Cable/)** e reinicie o PC se ele pedir.
2. No **Vortex Soundpad**, vá em **Ajustes → Áudio**, selecione **Cabo Virtual (VB-CABLE)** e confirme `CABLE Input` como saída.
3. Escolha seu microfone físico no repasse de voz (ou use o *"Escutar o dispositivo"* do Windows — o Vortex detecta automaticamente e evita voz duplicada).
4. No **Discord** (ou jogo), selecione **`CABLE Output (VB-Audio Virtual Cable)`** como dispositivo de entrada.

### Opção 2 — Modo Plug & Play (Capture APO, sem cabo virtual)

Injeta os sons diretamente no seu microfone real dentro do motor de áudio do Windows, sem precisar instalar cabo virtual.

1. No **Vortex Soundpad**, vá em **Ajustes → Áudio** e escolha **Modo Plug & Play (Capture APO)**.
2. Selecione seu microfone físico e clique em **Ativar neste Microfone (Admin)** (pede permissão de Administrador só uma vez; você pode reverter a qualquer momento em **Restaurar Original**).
3. Clique em **Testar Conexão APO** para confirmar que está ativo.
4. No Discord e nos jogos, continue usando o seu **microfone físico normal**.

> **Importante no Discord (para o modo Capture APO):** em *Configurações → Voz e Vídeo → Avançado*, **desative** *"Ignorar processamento de entrada de áudio do sistema"* e **feche o Discord completamente** (ícone perto do relógio → Sair) antes de abrir de novo.

---

## Dica rápida para o Discord não estragar seus áudios

Os filtros de voz do Discord tentam remover tudo que não parece fala humana — e acabam abafando músicas e memes. Em **Configurações → Voz e Vídeo**, vale deixar assim:

| Ajuste no Discord | Recomendação | Por quê |
| :--- | :--- | :--- |
| **Supressão de Ruído (Krisp)** | Desativado / Nenhum | Evita abafar ou cortar efeitos sonoros e músicas |
| **Cancelamento de Eco** | Desativado | Evita engolir partes do áudio |
| **Controle Automático de Ganho** | Desativado | Mantém o volume estável |
| **Sensibilidade de Entrada** | Manual (ex.: `-65 dB`) | Evita cortar sons mais baixos quando você não está falando |
| **Ignorar processamento do sistema** | Desativado *(obrigatório no modo APO)* | Quando ligado, o Discord pula o Capture APO |

---

## Solução de problemas

<details>
<summary><strong>Funciona no Gravador do Windows, mas não sai no Discord (Modo Capture APO)</strong></summary>

O Discord ativa por padrão a opção *"Ignorar processamento de entrada de áudio do sistema"*, que faz o Windows ignorar APOs de captura. Desative essa opção em **Voz e Vídeo → Avançado**, feche o Discord completamente pela bandeja do sistema e abra novamente. Se preferir não mexer nisso, use o **Modo VB-CABLE**.

</details>

<details>
<summary><strong>O teste do Capture APO falha no Windows 11</strong></summary>

Abra **Configurações do Windows → Sistema → Som → Entrada → [Seu Microfone] → Aprimoramentos de áudio** e selecione **"Efeitos Padrão do Dispositivo"**. Se estiver em *Desativado* ou *Voice Clarity*, o Windows bloqueia o carregamento do APO. (Quando nenhum som está tocando, o Vortex não altera sua voz.)

</details>

<details>
<summary><strong>Minha voz está saindo duplicada ou com eco (Modo VB-CABLE)</strong></summary>

Isso acontece quando *"Escutar o dispositivo"* está ligado no Windows ao mesmo tempo que o repasse interno de microfone. O Vortex tenta pausar o repasse interno automaticamente, mas para a configuração mais limpa, desmarque *"Escutar o dispositivo"* nas propriedades do seu microfone (`mmsys.cpl`) e deixe só o repasse do Vortex.

</details>

<details>
<summary><strong>Algum jogo ou app trava o microfone</strong></summary>

Pressione `Win + R`, digite `mmsys.cpl`, vá em **Gravação → [Seu Microfone] → Propriedades → Avançado** e desmarque *"Permitir que aplicativos assumam controle exclusivo deste dispositivo"*.

</details>

---

## Para desenvolvedores (compilar do zero)

O projeto usa **Tauri 2**, **Rust**, **C++ (Capture APO)**, **React 18**, **TypeScript** e **Tailwind CSS**.

```text
Soundpad/
├── src/                      # Frontend React + TypeScript
│   ├── app/                  # Shell principal, barra superior e rotas
│   ├── components/           # Cards, sidebar, modais, waveform e toasts
│   ├── features/             # Biblioteca, App Mic, Mídia, Editor, Guia, Sobre e Ajustes
│   ├── hooks/                # Atalhos globais e auto-updater
│   ├── i18n/                 # Traduções pt-BR e en-US
│   └── services/             # Bridge IPC com o backend Tauri
└── src-tauri/                # Backend Rust + Capture APO C++
    ├── apo/                  # Código-fonte C++ COM do Capture APO + script de build
    ├── resources/bin/        # vortex_capture_apo.dll e yt-dlp.exe empacotados
    └── src/                  # audio, commands, database, devices, downloads, editor, hotkeys, library, settings
```

### Pré-requisitos
- **Node.js 20+** e **npm**
- **Rust (stable)** via `rustup`
- **Visual Studio C++ Build Tools (x64)** *(apenas se quiser recompilar a DLL do Capture APO)*

### Rodando localmente

```powershell
# Instalar dependências do frontend
npm install

# (Opcional) Recompilar a DLL do Capture APO
powershell -ExecutionPolicy Bypass -File .\src-tauri\apo\build_apo.ps1

# Rodar em modo desenvolvimento
npm run tauri dev

# Gerar o instalador de produção
npm run tauri build
```

---

## Créditos e Licença

Criado por **Lucas Maia** (Discord: `yLexter`).  
Distribuído sob a licença **GNU GPL v3.0** — confira todos os detalhes em [LICENSE](LICENSE).
