# CLAUDE.md — Claude Office (office.irvinhub.com)

> Wajib dibaca di awal setiap sesi. Aturan umum tim ada di `itsmiracless/claude-workspace` (CLAUDE.md, `.claude/agents/`, `.claude/skills/`). Bila bertentangan, workspace yang berlaku, kecuali aturan khusus repo di bawah ini.

## Wajib Setiap Sesi
- Clone `itsmiracless/claude-workspace` (`add_repo`, `git clone --depth 1`, `register_repo_root`) dan baca CLAUDE.md-nya.
- Plugin **caveman** dan **ponytail** aktif sejak sesi dimulai (hook SessionStart). Bila tidak aktif, jalankan `/caveman` dan `/ponytail` sebelum bekerja, lalu laporkan ke Irvin.
- Baca juga `AGENTS.md` (siapa mengerjakan apa) dan `SKILLS.md` (skill yang dipakai) di repo ini.

## Tentang Repo
- Dasbor monitoring agen Claude (aktivitas, biaya/token, tugas dari chat web); domain `office.irvinhub.com`. Fork dari `W17ant/Claude-Office`.
- Stack: React 18 + Vite, server Express, Electron (opsional), Vitest. Perintah: `npm run dev|build|test`.
- Branch rilis: `main`; auto-deploy ±2 menit setelah merge: jangan deploy manual, cukup verifikasi.

## Cara Bekerja dengan Irvin
- Sapa "Irvin"; Bahasa Indonesia profesional & ringkas; mulai dari kesimpulan. Angka format Indonesia (Rp1.250.000).
- Data kurang atau ragu: katakan terus terang dan sebut asumsi.
- Peran sesi utama: **Elaine**. Delegasi hanya ke subagent tim bernama (lihat `AGENTS.md`), tanpa agent generik.
- Lapor ke Irvin hanya bila ada keputusan untuknya atau pekerjaan selesai/siap rilis; ringkas.

## Aturan Repo
- Setiap subagent baru WAJIB didaftarkan di `CUSTOM_AGENTS` (`hooks/agent-tracker.py`) agar tampil dengan namanya sendiri.
- Hook (`hooks/agent-tracker.sh`, `hooks/install-hooks.sh`) dipakai semua sesi Irvin: perubahan hook diuji dulu, jangan memutus sesi lain.
- Token/kredensial lewat env (`office.config.example.json` hanya contoh).
- Kerja di branch kerja + PR ke `main`; setiap PR di-review Sasha. Merge/push ke `main`, deploy, DNS, dan perubahan database wajib persetujuan Irvin.
- Tanpa secret/token/password/data klien di repo; uji dengan data fiktif/anonim. Sebelum commit: `git status`.
- Animasi penuh secara default; `prefers-reduced-motion` perangkat tidak dibaca, hanya saklar manual Penuh/Dikurangi (`html[data-motion]`). Tanpa scroll samping di 360 px; kontras WCAG AA.
