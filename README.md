# Vortex Soundpad — Desktop Audio Studio (Rust + Tauri 2 + React + TypeScript)

Aplicativo desktop de Soundpad para Windows 10/11 construído com **Rust + Tauri 2** no backend e **React 18 + TypeScript + Tailwind CSS** no frontend. Projetado para reprodução de baixa latência, mixagem multivoz, alteração de velocidade preservando o pitch via **WSOLA DSP**, integração nativa com **VB-CABLE (`CABLE Input`)**, importação de mídia por URL (**YouTube & Instagram Reels**) e **Editor de Áudio Não-Destrutivo com Waveform**.

---

## Principais Funcionalidades

1. **Biblioteca Inteligente com Sincronização em Tempo Real (`notify`)**:
   - Suporte nativo para `MP3`, `WAV`, `FLAC`, `OGG` e `M4A/AAC` via `Symphonia`.
   - Reconciliação automática de arquivos adicionados, removidos ou renomeados (via fingerprint SHA-256 parcial, preservando favoritos, ganho, velocidade e ordem personalizada).
   - Pesquisa em tempo real *case-insensitive* e *accent-insensitive* + 8 modos de ordenação (incluindo **Ordem Personalizada com Drag-and-Drop**).
2. **Motor de Áudio Real & DSP (`CPAL` + `Symphonia` + `WSOLA`)**:
   - **Ganho Individual (`0%` a `300%`)** com prevenção de clipping configurável (*Soft-Knee Limiter Tanh*, *Hard Clamp* ou *Auto-Gain Normalization*).
   - **Velocidade Individual (`0.50x` a `2.00x`)** com algoritmo **WSOLA (Waveform Similarity Overlap-Add)** que preserva o pitch original da voz.
   - **Persistência Independente de Ajustes**: configure separadamente se o Volume e a Velocidade devem ser mantidos ou restaurados para `100%` / `1.00x` após cada reprodução.
3. **Roteamento Duplo VB-CABLE + Monitoramento Local**:
   - Envia o fluxo principal para `CABLE Input (VB-Audio Virtual Cable)` e duplica opcionalmente o sinal em um buffer lock-free para seus fones/alto-falantes locais.
4. **Editor Não-Destrutivo com Waveform Sample-Accurate**:
   - Picos reais de amplitude em múltiplas resoluções (`128`, `1024`, `4096` buckets) renderizados em Canvas 2D com gradiente Azul/Violeta.
   - Divisão no cursor com a tecla **`S`** (`[------------------------]` $\rightarrow$ `[-----------][------------]`), movimentação de múltiplos clipes na timeline, exclusão (`Delete`) e *Ripple Delete* (fechar espaço), histórico completo **Undo/Redo (`Ctrl+Z` / `Ctrl+Y`)** e exportação como novo arquivo ou substituição segura.
5. **Importador de Mídia (YouTube & Instagram Reels)**:
   - Execução isolada e segura de `yt-dlp` e `ffmpeg` sem concatenação de shell, com prévia de metadados, confirmação de nome, progresso em tempo real e cancelamento.

---

## Como Configurar com VB-CABLE e Discord

1. Instale o driver gratuito **VB-CABLE Virtual Audio Device** (disponível em `vb-audio.com/Cable`).
2. No **Vortex Soundpad**, abra **Configurações $\rightarrow$ Áudio e Integração VB-CABLE**:
   - Em **Dispositivo de Saída Principal**, selecione `CABLE Input (VB-Audio Virtual Cable)`.
   - Ative **Monitoramento Local** e selecione seus fones de ouvido em **Dispositivo de Monitoramento** para ouvir os próprios áudios enquanto toca.
3. No **Discord** (ou jogo):
   - Em *Configurações de Voz e Vídeo $\rightarrow$ Dispositivo de Entrada (Microfone)*, selecione `CABLE Output (VB-Audio Virtual Cable)`.

---

## Comandos de Desenvolvimento e Build

```bash
# Instalar dependências do frontend
npm install

# Executar servidor de desenvolvimento Vite (com fallback WebAudio real para testes rápidos)
npm run dev

# Executar aplicativo Desktop completo (Tauri 2 + Rust Backend)
npm run tauri dev

# Gerar instalador de produção Windows (.msi / .exe NSIS)
npm run tauri build
```
