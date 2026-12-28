# Isolated Virtual Input & Audio Overlay (`overlay/extension-isolated-io/`)

These four Apache-2.0 extension overlay modules implement the **virtual keyboard, virtual mouse, touch, wheel, virtual clipboard, and muted background audio** runtime for `virtual_input` and `virtual_audio` tools.

> **Important**: No upstream official Vibe Browser extension binaries (`background.js`, `AiAgent.js`, `manifest.json`, etc.) are redistributed here. Only these self-authored overlay modules are included.

## Included Modules
| File | Role |
| --- | --- |
| `isolated-io.mjs` | Core `validateSteps()` + `createIsolatedRuntime()` — enforces strict background-only AI-created tab ownership (`vibeTabLifecycleSessionV1`), supports both `dom` (isolated-world) and `cdp` (`Emulation.setFocusEmulationEnabled`, trusted events) engines, and guarantees release of held keys/buttons on errors or foreground switch. |
| `isolated-dom.mjs` | Isolated-world DOM event dispatcher for virtual mouse (`move`/`down`/`up`/`click`/`wheel`/`touch`), virtual keyboard (`key`/`keyDown`/`keyUp`/`text`), and per-sequence virtual clipboard (`copy`/`paste`) without touching OS input or clipboard. |
| `isolated-audio.mjs` | Same-origin direct HTTP(S) muted background audio extraction helper (bounded 8 MiB source, 1–10 s PCM WAV output). |
| `isolated-stream.mjs` | Bounded muted background audio stream/record controller. |

## Safety Guarantees
- **Zero OS interference**: Never moves the OS cursor, presses OS keys, or reads/writes the OS clipboard.
- **Background-only AI-owned tab guard**: Rejects active, highlighted, pinned, incognito, discarded, frozen, or legacy/user-owned tabs before running steps or acquiring CDP.
- **Restricted modifier chords**: Blocks native browser/OS shortcuts (e.g., `Ctrl+C`, `Ctrl+V`) in favor of sequence-local virtual `copy`/`paste`.
- **Automatic cleanup**: Always releases pressed keys/buttons and detaches CDP in `finally` blocks.

## Deployment Helper (Unpacked Extension Directory)
To copy these modules into an unpacked Vibe Browser extension directory with SHA-256 verification (without overwriting upstream `background.js`):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Install-IsolatedIoOverlay.ps1 `
  -ExtensionDir "C:\path\to\unpacked-vibe-extension"
```

---

## 日本語概要（仮想キーボード・仮想マウス・音声モジュール）
`virtual_input`（仮想キーボード・仮想マウス・タッチ・ホイール・シーケンス内仮想クリップボード）および `virtual_audio`（ミュート済みバックグラウンドタブの音声状態確認・抽出）を構成する4つの拡張機能オーバーレイモジュールを同梱しています。

- OS のマウスカーソル・キーボード・クリップボードには一切触れず、AI作成のバックグラウンドタブ（`vibeTabLifecycleSessionV1`）のみで動作します。
- `dom`（分離ワールド）および `cdp`（`Emulation.setFocusEmulationEnabled` による信頼済みイベント）の両エンジンに対応し、エラー時・前面化時は押下中キー/ボタンを必ず解放します。
- 公式拡張機能本体（`background.js` 等）は再配布規約に従い同梱していません。展開済み拡張機能ディレクトリへの配置は `scripts\Install-IsolatedIoOverlay.ps1` を使用してください。
