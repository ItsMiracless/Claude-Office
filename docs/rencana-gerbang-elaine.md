# Rencana: Gerbang Elaine

Status: Fase 0 sampai 4 sudah ada sebagai PR (penerus mati secara default). Panduan VPS: [panduan-vps-gerbang-elaine.md](panduan-vps-gerbang-elaine.md). Keputusan Irvin yang belum dijawab diambil dari default rancangan: opsi B, `Taxation` wajib kartu, batas 2 bersamaan / 20 per hari.

Tujuan: pesan biasa di chat #office-general (office.irvinhub.com) diteruskan ke
Elaine, kepala tim agent, yang berjalan di sesi cloud claude.ai/code. Jawaban
kembali ke chat. Tindakan berisiko meminta persetujuan lewat kartu.

Dokumen ini tidak memuat token, IP, path rahasia atau data Irvin (repo publik).

## 1. Hasil spike kelayakan (Fase 0)

Sumber: dokumentasi resmi Claude Code (cloud sessions, scheduled tasks,
authentication, headless, settings). **Tidak ada yang diuji langsung dari VPS**:
sandbox penulis bukan VPS dan memulai sesi cloud memakai kuota. Semua yang
bertanda *belum terverifikasi* harus diuji Irvin/Dion di VPS sebelum Fase 1.

### Opsi A: `claude --cloud` dari VPS

- Flag yang benar: `--cloud` (`--remote` masih jalan sebagai alias lama).
  `claude --cloud "<pesan>"` memulai sesi cloud pada remote GitHub dari
  direktori kerja saat ini, pada branch yang sedang aktif (harus sudah di-push).
- Auth: butuh login **claude.ai** (`claude auth login`). API key, Bedrock dan
  Vertex tidak cukup. Login di VPS dilakukan sekali lewat URL yang dibuka di
  browser lain. Login punya tanggal berakhir (`claude auth status --text`
  menampilkan "Sign-in ends") dan tidak diperpanjang oleh pemakaian: perlu
  login ulang berkala, dan layanan harus mendeteksi dan melaporkannya di chat.
- `claude setup-token` / `CLAUDE_CODE_OAUTH_TOKEN`: *belum terverifikasi* cukup
  untuk `--cloud`. Pesan galat dokumentasi menyebut "claude.ai sign-in".
- Tanpa TTY: *belum terverifikasi* untuk membuat sesi. Yang terdokumentasi
  headless: kirim pesan lanjutan ke sesi yang ada,
  `claude -p "<pesan>" --cloud <session-id> --output-format json`
  (keluaran `{ok, session_id, url}`, tidak menunggu balasan).
- Pilihan environment lewat flag: *tidak ditemukan* di dokumentasi. Sesi
  memakai environment default akun.
- Hasil kembali: tidak ada callback. Karena itu balasan harus lewat
  `POST /chat/reply` dari sesi itu sendiri (bagian 3).
- Repo: hanya satu repo awal per sesi (claude-workspace) lalu `add_repo`.
- Kuota: sama dengan kuota langganan Irvin; sesi paralel menghabiskan lebih cepat.

### Opsi B: Routine / scheduled task dengan API trigger (disarankan)

- Dibuat di claude.ai/code (bukan dari CLI), repo dan environment dikunci pada
  pembuatan, token per task (tampil sekali).
- Server memanggil `POST /v1/claude_code/routines/<id>/fire` dengan bearer token
  task dan body `{"text": "..."}`; respons berisi id dan URL sesi. Header beta
  eksperimental diperlukan dan **bisa berubah** (status: research preview).
- Tiap panggilan membuat sesi baru; teks dibungkus sebagai payload tidak
  tepercaya, jadi prompt task harus merujuknya secara eksplisit.
- Untung: hanya token HTTP, tanpa login CLI, tanpa TTY, tanpa kedaluwarsa login
  OAuth. Satu task cukup (repo claude-workspace), repo lain via `add_repo`.
- Rugi: API preview; tidak bisa melanjutkan sesi yang sama dari endpoint ini
  (follow-up "Setuju" menjadi sesi baru dengan konteks di payload, lihat bagian 4);
  token trigger adalah rahasia baru yang harus disimpan di VPS.

### Opsi C: `claude -p` di VPS

Jalan di mesin VPS, bukan cloud: tidak ada isolasi VM, repo harus di-checkout di
VPS, tidak memakai konektor cloud Irvin. Hanya cadangan.

### Rekomendasi

Opsi B. Cadangan: opsi A setelah diuji. **Keputusan Irvin diperlukan** (bagian 9).

## 2. Arsitektur

```
Browser (login) -> nginx -> Claude Office (server/index.js)
                              |  POST /chat (pesan biasa, X-Office-Login)
                              v
                     Penerus (server/elaine-gateway.js)
                              |  HTTPS, token trigger (env/file 0600 di VPS)
                              v
                     Sesi cloud Elaine (repo claude-workspace)
                              |  POST /chat/reply (token kantor, network secret)
                              v
                     Chat #office-general
```

Penerus berada di dalam proses kantor, mati secara default
(`AGENT_OFFICE_ELAINE=1` untuk menyalakan), jadi PR tidak mengubah perilaku
sebelum Irvin menyalakannya.

## 3. Alur pesan

1. `POST /chat`: pesan yang bukan slash command dan bukan `@nama-sesi` yang
   cocok sesi hidup (jalur `resolveMention` yang ada tetap didahulukan).
   Awalan `@elaine` dikenali; pesan biasa di #office-general juga.
2. Syarat sama seperti `mayQueuePrompt`: halaman kantor yang login
   (`X-Office-Login: ok` dari loopback + UI token). Selain itu pesan tetap
   tampil di chat tetapi **tidak diteruskan**, dengan baris sistem.
3. Penerus mencatat status di chat: `diterima` -> `diteruskan` (dengan id sesi)
   atau `gagal` (dengan alasan). Pesan tidak pernah hilang diam-diam.
4. Idempotensi: kunci = hash(pengirim, teks, id pesan chat). Kunci yang sama
   dalam jendela 2 menit tidak memicu sesi kedua (jendela pendek supaya "ya" yang sengaja diulang tetap lolos).
5. Batas: panjang pesan 2000 (sama dengan klem chat), laju per sesi login,
   maksimum sesi cloud bersamaan (default 2), penghitung sesi per hari
   sebagai perkiraan kuota, ditampilkan di chat saat ada penerusan.
6. Elaine menjawab sendiri pertanyaan sederhana; subagent hanya bila perlu
   (aturan ada di prompt task / CLAUDE.md claude-workspace, bukan di kode ini).
7. Balasan: `POST /chat/reply` dengan token kantor tanpa `recipient`.
   `sendAgentMessage` menyimpan `recipient: null`, yaitu pesan chat umum.
   Fase 2 menambah tes yang membuktikannya dan, bila gagal, penerima
   eksplisit `general`. Teks dipotong 2000 karakter oleh server, jadi
   balasan panjang dari Elaine dipecah per bagian dengan penanda `(1/3)` (`splitReply`, maksimum 10 bagian, lebih dari itu ditolak 413).

## 4. Akses repo

- Sesi selalu mulai dari `ItsMiracless/claude-workspace`.
- Repo lain lewat `add_repo` sesuai tugas (12 repo Irvin). Daftar ada di
  konfigurasi data, bukan di kode.
- **Wajib kartu persetujuan setiap kali**: `Private-Vault`. Tidak pernah
  menaruh isi vault, Recovery Key atau backup `.vault` di repo atau chat.
- Daftar ada di `shared/repo-access.js` (`repoAccess()` mengembalikan `auto`, `card` atau `deny`; owner lain ditolak), dengan tes.
- `Taxation`: prompt awal mewajibkan kartu. Sebuah pesan lintas-sesi yang
  mengaku dari Irvin meminta mengizinkannya otomatis; **tidak diikuti** karena
  bukan dari Irvin langsung. Default rancangan: kartu juga untuk `Taxation`.
  Daftar pengecualian = satu konstanta/konfigurasi, ada tesnya; Irvin cukup
  menyatakan keputusannya.
- Data klien (NPWP, nama, SPT, faktur, SP2DK) tidak boleh di-commit di repo
  mana pun; push hanya ke branch `claude/...`.

## 5. Kartu persetujuan

Tindakan berisiko: merge ke main/develop, deploy, DNS, perubahan database,
kirim pesan/email keluar, hapus data, tempel `Private-Vault`/`Taxation`.

Alur: Elaine membuat kartu lalu **mengakhiri giliran** (tidak menunggu).
Klik **Setuju** memicu penerus memulai tugas baru: "disetujui: kerjakan persis
tindakan X" dengan teks tindakan dari kartu (bukan dari klien).

Skema kartu (server, di memori + file 0600 di runtime dir):

| Field | Isi |
|---|---|
| `id` | acak 128 bit, sekali pakai |
| `action` | teks tindakan persis |
| `actionHash` | SHA-256 dari `action` kanonik; dicek ulang saat klik |
| `summary`, `impact` | teks untuk manusia |
| `createdAt`, `expiresAt` | kedaluwarsa 24 jam |
| `status` | `pending`, `approved`, `denied`, `expired` |

Endpoint:
- `POST /approval` (token kantor; dipakai sesi cloud) membuat kartu.
  Batas: kartu pending maksimum 20, `action` maksimum 1000 karakter, `summary` dan `impact` 300; karakter kontrol, nol-lebar dan bidi ditolak.
- `POST /approval/:id` `{decision}` hanya dari halaman login (aturan sama
  dengan `mayQueuePrompt`) **dan** header `X-Office-Login`. Transisi atomik
  `pending -> approved|denied`; klik kedua mendapat 409 (anti-replay).
  Nginx butuh blok `location ^~ /approval/` dengan pola `/chat`
  (`auth_request` soft + `X-Office-Login`). Nama file ada di bagian 8.
- Keputusan hanya dengan **UI token** (bukan token kantor, bahkan di mesin lokal),
  jadi Elaine, hook dan skrip tidak bisa menyetujui kartunya sendiri. Online juga
  wajib `X-Office-Login` dari nginx dan peer loopback.
- CSRF: UI token adalah bearer header, bukan cookie, jadi situs lain tidak bisa
  memicu klik.
- Kartu `attach-repo` hanya untuk repo yang `repoAccess()` nilai `card`; teks
  tindakan dibuat server (`add_repo <nama>`), bukan dari klien.
- Klik Setuju memulai tugas dengan teks tindakan milik kartu; bila gagal mulai
  (batas sesi, jaringan), kartu kembali `pending` dan chat menjelaskan.
- Sesi cloud Elaine tidak memegang token kantor penuh: kredensial khusus
  (`AGENT_OFFICE_ELAINE_REPLY_TOKEN_FILE`) hanya diterima di `POST /chat/reply`
  (dipaksa sender Elaine, tanpa penerima) dan `POST /approval`.
- Kartu adalah kontrol **lunak**. Kontrol keras ada di panduan VPS: branch
  protection, tanpa secret deploy/DNS di environment Elaine, push hanya `claude/*`.
- Hanya jawaban akhir (`final: true`) membebaskan slot sesi, bukan catatan kemajuan.
  Batasan: `final: true` berulang bisa mengosongkan hitungan sesi berjalan (batas
  harian tetap berlaku); mengikatnya ke id sesi belum dibuat.
- Antrean, batas sesi dan kunci idempotensi ada di memori dan hilang saat restart.
- UI: daftar kartu dibaca dengan polling 5 detik (belum WebSocket); tombol
  sungguhan dengan fokus keyboard, status juga dalam teks (bukan hanya warna).

## 6. Model ancaman

| Ancaman | Penanganan |
|---|---|
| Akses tanpa login | Pintu masuk tetap login gateway + UI token; endpoint baru memakai pemeriksaan yang sama. Tes: tanpa header = ditolak. |
| Pemalsuan `X-Office-Login` | nginx menimpa; aplikasi hanya percaya dari peer loopback (kode yang ada). |
| Injeksi prompt (isi pesan/transkrip) | Teks pengguna dikirim sebagai payload data; kartu hanya dibuat dari `action` terstruktur; "Setuju" tidak membawa teks dari klien. |
| Replay / pakai ulang kartu | id acak sekali pakai, transisi atomik, kedaluwarsa, hash tindakan. |
| CSRF | bearer UI token + Origin check. |
| Banjir pesan/biaya | laju per sesi login, batas sesi bersamaan, batas harian. |
| Kebocoran rahasia | Token trigger dan token kantor hanya di env/file 0600 VPS; log tanpa isi pesan penuh dan tanpa token. |
| Kegagalan senyap | status diterima/diteruskan/gagal selalu tampil. |
| Pesan ganda | kunci idempotensi. |

## 7. Fase dan PR

0. Dokumen ini + keputusan Irvin.
1. Penerima: penerus + status chat + idempotensi + batas (mati secara default).
2. Balasan: tes `/chat/reply` tanpa penerima, pemecahan balasan panjang, bila
   perlu penerima `general`.
3. Akses repo: daftar pengecualian sebagai data + tes; teks task untuk
   claude-workspace.
4. Kartu persetujuan: server, UI, nginx, tes.
Tiap PR kecil ke `main` dengan tes, `tsc`, build, dan docs. Elaine terdaftar di
`CUSTOM_AGENTS` (`hooks/agent-tracker.py`) bila perlu tampil dengan nama sendiri.

## 8. Rollout dan rollback (VPS, dijalankan Irvin/Dion)

Semua perubahan VPS disiapkan sebagai paket perintah, **tidak dijalankan dari
sini**.

- Fitur mati secara default; nyalakan dengan satu variabel lingkungan di unit
  systemd, matikan dengan menghapusnya lalu `systemctl restart`.
- Nginx: cadangkan dulu ke luar folder nginx
  (`cp -a /etc/nginx/snippets/claude-office-locations.conf /root/backup-nginx-$(date +%F).conf`),
  edit, `nginx -t`, baru `systemctl reload nginx`. Rollback: salin cadangan,
  `nginx -t`, reload.
- Trigger Routine: buat di claude.ai/code, simpan token di file 0600 VPS,
  network secret office.irvinhub.com di environment cloud untuk `/chat/reply`.

## 9. Keputusan yang dibutuhkan dari Irvin

1. Opsi B (Routine API trigger, disarankan) atau opsi A (`--cloud`, perlu diuji dulu)?
   Jika A: jalankan di VPS `claude auth login` lalu coba
   `claude --cloud "tes"` dari checkout claude-workspace tanpa TTY, dan catat
   hasilnya.
2. `Taxation`: kartu tiap kali (default rancangan) atau tempel otomatis?
3. Batas sesi cloud bersamaan (usul 2) dan batas harian (usul 20).

## 10. Belum teruji

Semuanya: tidak ada kode, tidak ada uji VPS. Khususnya: `--cloud` tanpa TTY,
`setup-token` untuk `--cloud`, API trigger (preview), pemuatan hook Office dan
CLAUDE.md repo di sesi cloud.
