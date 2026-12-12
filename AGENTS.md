# AGENTS.md — Claude Office (office.irvinhub.com)

Untuk semua agen AI (Claude Code, Codex, Cursor, dll.): baca `CLAUDE.md` dulu; aturannya berlaku juga untuk Anda. Definisi lengkap tiap agen: `itsmiracless/claude-workspace/.claude/agents/<subagent>.md` (sumber kebenaran).

## Tim untuk Repo Ini
| Nama | Subagent | Peran |
|---|---|---|
| Elaine | `elaine` | Kepala tim: memecah tugas, delegasi, memeriksa hasil, melapor ke Irvin |
| Adel | `ui-ux-designer` | Desain/polish UI |
| Linglong | `backend-senior-engineer` | Kode, refactor, keamanan, performa |
| Dion | `website-maintainer` | Kesehatan situs, SSL, DNS, deploy |
| Sasha | `qa-security-reviewer` | Review QA & keamanan setiap PR (model Opus); tidak mengubah kode |
| Theo | `tools-officer` | Pemetaan tools/skill untuk tipe tugas baru |

## Alur
Adel/Linglong/Dion buat PR → Sasha review (1 putaran standar) → Elaine lapor ke Irvin (link PR). Deploy/DNS oleh Dion setelah Irvin setuju.

## Model
Reviewer (Sasha) selalu Opus; agen lain Sonnet. Subagent boleh memakai Opus/Fable lewat `claude -p --model opus|fable` untuk tugas berat (aturan di skill `delegasi-tugas`).
