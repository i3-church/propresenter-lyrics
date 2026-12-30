# Progresso — fork i3-church

Arquivo de handoff do trabalho da i3 neste fork (upstream: `JoshNassar94/propresenter-lyrics`).
Leia isto primeiro ao retomar.

## Objetivo atual

Rodar o **Worship Lyrics** no **Windows**, no mesmo computador do ProPresenter 7 (a igreja usa
ProPresenter no Windows). Branch: `main` (o port veio da PR #1, `windows-port`, mergeada em 2026-12-30).

## Estado

| Parte | Windows | Observação |
|---|---|---|
| Página de letras, editor de visual, `serve.mjs` | ✅ funciona | Já eram multiplataforma |
| Carregar o runtime NDI via koffi | ✅ verificado | NDI 6.4, `C:\Program Files\NDI\NDI 6 Tools\Runtime\Processing.NDI.Lib.x64.dll` |
| Sender NDI (Electron) em modo mock | ✅ verificado | Fonte `<PC> (Lyrics)` 1920×1080 aparece e é recebida pelo `ndi-probe` |
| Fluidez | ⚠️ ~51–54 fps | Alvo 60. Gargalo: captura bitmap (~10 ms/frame na thread principal) |
| Teste com ProPresenter de verdade | ✅ funciona (dev) | 2026-12-22, ProPresenter em pt-BR: letras chegam, prop + look ok. Rolagem "um pouco engasgada" no laptop de dev (sem GPU dedicada, sobrecarregado) |
| Teste no PC da igreja | ✅ fluido | 2026-12-28: rolagem fluida. Troca de slide parece alguns ms mais lenta que o ProPresenter puro. Log de fps ainda não coletado |
| Log em arquivo | ✅ verificado | `%APPDATA%\worship-lyrics-ndi\<nome>\lyrics-ndi.log`, bandeja → Open Log. Inclui a saída do `serve.mjs` |
| Build `.exe` (`npm run build`) | ⏳ não testado | Código pronto em `build.js` |
| "Start with Windows" | ⏳ não testado | Item no menu da bandeja |

Máquina de dev: ProPresenter 22.1 e NDI Tools 6 instalados no Windows.

## Medições (laptop Core Ultra 5 235U, modo mock, `tools/ndi-probe.js`, 12 s)

| Modo | fps recebidos | travadas | cópia/frame |
|---|---|---|---|
| `--alpha straight` (padrão) | 53,3–53,9 | 0 | 5–7 ms |
| `--alpha premultiplied` | 50,8 | 4 | ~10 ms |

A conversão de alpha em JS não é o gargalo (premultiplied não melhorou). O próximo ganho real é
ler o frame direto da GPU (textura D3D11 compartilhada que o Electron entrega no Windows,
`textureInfo.handle.ntHandle`), como o caminho IOSurface do macOS.

## O que mudou no código (branch `windows-port`)

- `ndi-sender/ndi-lib-path.js` (novo): acha o runtime NDI por plataforma (env `NDI_LIB`, `vendor/`,
  `NDI_RUNTIME_DIR_V6`, pastas padrão do NDI Tools/Runtime/SDK).
- `ndi.js`: alpha premultiplied → straight em JS fora do macOS (`Int32Array`; ~10 ms/frame 1080p).
- `main.js`: captura bitmap fora do macOS; `--alpha straight|premultiplied`; ícone da bandeja
  desenhado em código (cinza/verde/laranja); clique esquerdo abre o menu; "Start with Windows";
  detecta outro servidor web na porta (não só "responde"); força o tamanho da janela no Windows;
  aceita `--opcao=valor`.
- `serve.mjs`: mensagem clara quando a porta está ocupada.
- `build.js`: empacota `win32` com a DLL do NDI e gera zip com `tar`.
- `tools/ndi-probe.js`: usa a mesma busca do runtime NDI.
- `package.json`: `allowScripts` para o koffi (npm 11.21+).

## Armadilhas descobertas

- **Chromium no Windows sai calado (código -1) se uma URL em argumento separado vier seguida de
  outros argumentos**: `--url http://x/ --fps 30` quebra; use `--url=http://x/` ou a URL por último.
  Antes de achar isso, parecia instabilidade aleatória.
- **Windows encolhe a janela offscreen para a área útil da tela** (1080 − barra de tarefas = 1032) e
  os frames eram descartados. Corrigido com `setContentSize` depois de criar a janela.
- **Porta 8080 ocupada pelo Docker do WSL** nesta máquina de dev (um WordPress respondia). Para testar
  aqui use `--url=http://localhost:8090/?mock=1`. Na máquina da igreja provavelmente estará livre.
- **npm 11.21+ pula scripts de instalação**: o koffi precisa de `allowScripts`; o binário do Electron
  pode faltar — rode `node node_modules/electron/install.js`.
- **No Windows o Electron não escreve no PowerShell** (é programa de janela): `console.log` some.
  Por isso o log também vai para arquivo (bandeja → Open Log).
- **Electron/NDI rodam no lado Windows**, não dentro do WSL. Node dentro do WSL é ~3× mais lento e
  engana benchmarks. Cópia de trabalho Windows: `C:\Users\ViniciusArantes\dev\propresenter-lyrics`
  (sincronizada do WSL com `rsync`, sem `.git`/`node_modules`).
- Variáveis de ambiente instaladas depois do WSL iniciar (ex.: `NDI_RUNTIME_DIR_V6`) não aparecem para
  processos Windows abertos a partir do WSL; por isso o fallback por pasta padrão.

## Como retomar

```bash
# no WSL: sincronizar para a cópia Windows
rsync -a --exclude .git --exclude node_modules --exclude dist \
  ~/projects/i3-projects/propresenter-lyrics/ /mnt/c/Users/ViniciusArantes/dev/propresenter-lyrics/
```

No Windows (PowerShell), em `C:\Users\ViniciusArantes\dev\propresenter-lyrics\ndi-sender`:

```powershell
npm start -- --verbose --url=http://localhost:8090/?mock=1
node tools\ndi-probe.js Lyrics --seconds 12     # mede a fluidez
```

## Próximos passos

1. Coletar o log de fps no PC da igreja (`--verbose`, depois bandeja → Open Log).
2. Investigar o atraso na troca de slide: polling 100 ms + stream, buffer do receptor NDI no
   ProPresenter e a captura bitmap somam latência; a animação em si dura `scrollMs` (520 ms).
3. Se o log mostrar menos de ~58 fps no PC da igreja, implementar a leitura da textura D3D11
   (equivalente ao `iosurface.js`).
4. Testar `npm run build` e o `.exe` empacotado; testar "Start with Windows".
5. ~~Merge da PR #1~~ feito em 2026-12-30 (`635ddd4`). Novo trabalho: branch a partir do `main`.

Dica: no ProPresenter em português, os Props ficam no painel direito (Show Controls); o editor do
prop abre com duplo clique.

## Instalar no PC da igreja

1. Instalar Node.js LTS (Windows), Git e NDI Tools.
2. PowerShell:
   ```powershell
   git clone https://github.com/i3-church/propresenter-lyrics
   cd propresenter-lyrics\ndi-sender
   npm install
   node node_modules\electron\install.js   # só se npm start reclamar do Electron
   npm start -- --verbose
   ```
3. Configurar o ProPresenter como no README (rede 57807, entrada NDI Straight, prop e look "Lyrics View").
4. Observar fluidez na saída e os fps no log (`--verbose`).
