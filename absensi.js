/* ============================================================
   ABSENSI & NILAI — logic
   Struktur Firestore:
   - kelas_absensi { nama, jenjang, urutan, aktif, tahunAjaran:'2026/2027' }
   - siswa         { kelasId, nama, jk:'L'|'P', nisn, tanggalLahir:'YYYY-MM-DD', urutan }
   - pertemuan     { kelasId, tanggal:'YYYY-MM-DD', materi,
                      kehadiran: { [siswaId]: 'H'|'S'|'I'|'A' } }
     doc id = `${kelasId}_${tanggal}` (upsert per kelas+tanggal)
     Semester ditentukan dari tanggal: Juli–Desember = Ganjil, Januari–Juni = Genap.
   - nilai         { kelasId, siswaId, tp, nilai, tanggal, tahunAjaran, semester }
     doc id 2026/2027 Ganjil (data lama) = `${kelasId}_${siswaId}_${tp}`
     doc id periode lain                = `${kelasId}_${siswaId}_${TA}_${semester}_${tp}`
   - pengumuman    { judul, isi, aktif }  doc id = 'ujian' (dipakai di beranda index.html)
   - statistik     { total }              doc id = 'pengunjung' (total kunjungan, tidak publik)
   - statistik_harian { tanggal, jumlah } doc id = 'YYYY-MM-DD' (kunjungan per hari, tidak publik)

   CATATAN PERIODE: data yang dibuat sebelum fitur periode (tanpa field tahunAjaran/semester)
   otomatis dianggap milik 2026/2027 Ganjil. Tidak ada data lama yang dipindah/diubah ID-nya.
   ============================================================ */

const TP_LIST = ['TP1','TP2','TP3','TP4','TP5','TP6','TP7','TP8'];
const state = {
  kelasPublik: null,
  publikTA: null,
  cariTerakhir: null,
  editKelasId: null,
  adminKelasCache: [],
  adminFilterTA: null,
  kelasSelectCache: {},
  siswaCacheByKelas: {},
  lastRekap: null,
  lastJurnal: null,
  editJurnalId: null,
  pengaturanGuru: { namaGuru: '', nipGuru: '' },
  pengaturanSekolah: { namaKamad: '', nipKamad: '', kota: '' }
};

function bannerOk(el, msg){ el.innerHTML = `<div class="banner banner-ok">${msg}</div>`; }
function bannerErr(el, msg){ el.innerHTML = `<div class="banner banner-error">${msg}</div>`; }
function escapeHtml(str){
  return String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
}

/* ---------------- PERIODE (Tahun Ajaran & Semester) ---------------- */
const PERIODE_LAMA = { tahunAjaran: '2026/2027', semester: 'Ganjil' };

function tanggalLokalHariIni(){
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function periodeDariTanggal(tgl){
  const [y, m] = String(tgl).split('-').map(Number);
  return m >= 7
    ? { tahunAjaran: `${y}/${y+1}`, semester: 'Ganjil' }
    : { tahunAjaran: `${y-1}/${y}`, semester: 'Genap' };
}
function periodeHariIni(){ return periodeDariTanggal(tanggalLokalHariIni()); }
function taKelas(k){ return (k && k.tahunAjaran) || PERIODE_LAMA.tahunAjaran; }
function semesterDefaultUntuk(ta){
  const p = periodeHariIni();
  if(ta === p.tahunAjaran) return p.semester;
  return ta < p.tahunAjaran ? 'Genap' : 'Ganjil';
}
function isPeriodeLama(p){ return p.tahunAjaran === PERIODE_LAMA.tahunAjaran && p.semester === PERIODE_LAMA.semester; }
function labelPeriode(p){ return `Semester ${p.semester} ${p.tahunAjaran}`; }
function kodePeriode(p){ return `${p.tahunAjaran.replace('/','-')}_${p.semester}`; }
function rentangTanggalPeriode(p){
  const [y1, y2] = p.tahunAjaran.split('/').map(Number);
  return p.semester === 'Ganjil' ? [`${y1}-07-01`, `${y1}-12-31`] : [`${y2}-01-01`, `${y2}-06-30`];
}
function tanggalDalamPeriode(tgl, p){
  const [a, b] = rentangTanggalPeriode(p);
  return !!tgl && tgl >= a && tgl <= b;
}
function nilaiMilikPeriode(d, p){
  return (d.tahunAjaran || PERIODE_LAMA.tahunAjaran) === p.tahunAjaran
      && (d.semester || PERIODE_LAMA.semester) === p.semester;
}
function idDokNilai(kelasId, siswaId, tp, p){
  return isPeriodeLama(p) ? `${kelasId}_${siswaId}_${tp}` : `${kelasId}_${siswaId}_${kodePeriode(p)}_${tp}`;
}
function daftarTahunAjaran(ekstra){
  const sekarang = periodeHariIni().tahunAjaran;
  const y2 = Number(sekarang.split('/')[1]);
  const set = new Set([PERIODE_LAMA.tahunAjaran, sekarang, `${y2}/${y2+1}`]);
  (ekstra || []).forEach(t => { if(t) set.add(t); });
  return [...set].sort().reverse();
}
function opsiTahunAjaran(terpilih, ekstra){
  return daftarTahunAjaran(ekstra).map(t => `<option value="${t}" ${t===terpilih?'selected':''}>${t}</option>`).join('');
}
function periodeDariPilihan(kelasId, semesterSelId){
  const k = state.kelasSelectCache[kelasId] || state.adminKelasCache.find(x => x.id === kelasId);
  return { tahunAjaran: taKelas(k), semester: document.getElementById(semesterSelId).value };
}
function normNama(n){ return String(n || '').trim().toLowerCase().replace(/\s+/g,' '); }

/* ---------------- PUBLIC ---------------- */
function showPublicView(id){
  document.querySelectorAll('#publicApp > div').forEach(el => el.classList.add('hidden'));
  document.getElementById(id).classList.remove('hidden');
  window.scrollTo({top:0, behavior:'smooth'});
}

async function loadKelasPublik(){
  const box = document.getElementById('kelasPublikList');
  const selTA = document.getElementById('publikTahunAjaran');
  box.innerHTML = '<div class="loading">Memuat daftar kelas…</div>';
  try{
    const snap = await db.collection('kelas_absensi').where('aktif','==',true).orderBy('jenjang').orderBy('urutan').get();
    if(snap.empty){ box.innerHTML = '<div class="empty">Belum ada kelas terdaftar.</div>'; selTA.innerHTML = ''; return; }
    const semua = [];
    snap.forEach(doc => semua.push({id:doc.id, ...doc.data()}));

    const taTersedia = [...new Set(semua.map(taKelas))].sort().reverse();
    const sekarang = periodeHariIni().tahunAjaran;
    if(!state.publikTA || !taTersedia.includes(state.publikTA)){
      state.publikTA = taTersedia.includes(sekarang) ? sekarang : taTersedia[0];
    }
    selTA.innerHTML = taTersedia.map(t => `<option value="${t}" ${t===state.publikTA?'selected':''}>${t}</option>`).join('');

    const list = semua.filter(k => taKelas(k) === state.publikTA);
    if(!list.length){ box.innerHTML = '<div class="empty">Belum ada kelas untuk tahun ajaran ini.</div>'; return; }
    box.innerHTML = '<div class="grid-cards" id="gridKelasPublik"></div>';
    const grid = document.getElementById('gridKelasPublik');
    list.forEach(d => {
      const c = document.createElement('div');
      c.className = 'card';
      c.innerHTML = `<p class="k">${escapeHtml(d.nama)}</p><p class="d">Kelas ${escapeHtml(d.jenjang)}</p>`;
      c.addEventListener('click', () => bukaRekapPublik(d.id, d));
      grid.appendChild(c);
    });
  }catch(err){
    box.innerHTML = `<div class="empty">Gagal memuat. ${escapeHtml(err.message)}</div>`;
  }
}
document.getElementById('publikTahunAjaran').addEventListener('change', (e) => { state.publikTA = e.target.value; loadKelasPublik(); });
document.getElementById('crumbKelasPublik').addEventListener('click', () => { showPublicView('viewKelasPublik'); loadKelasPublik(); });

async function bukaRekapPublik(kelasId, d){
  state.kelasPublik = {id:kelasId, ...d};
  state.cariTerakhir = null;
  const ta = taKelas(d);
  document.getElementById('rekapEyebrow').textContent = `Kelas ${d.jenjang} · Tahun Ajaran ${ta}`;
  document.getElementById('rekapTitle').textContent = d.nama;
  const selSem = document.getElementById('publikSemester');
  selSem.value = semesterDefaultUntuk(ta);
  showPublicView('viewRekapPublik');
  await renderRekapPublikCari(kelasId, document.getElementById('rekapTable'), { tahunAjaran: ta, semester: selSem.value });
}
document.getElementById('publikSemester').addEventListener('change', (e) => {
  const k = state.kelasPublik;
  if(!k) return;
  renderRekapPublikCari(k.id, document.getElementById('rekapTable'), { tahunAjaran: taKelas(k), semester: e.target.value });
});

async function renderRekapPublikCari(kelasId, box, periode){
  box.innerHTML = '<div class="loading">Memuat data…</div>';
  try{
    const [siswaSnap, pertemuanSnap, nilaiSnap] = await Promise.all([
      db.collection('siswa').where('kelasId','==',kelasId).orderBy('nama').get(),
      db.collection('pertemuan').where('kelasId','==',kelasId).get(),
      db.collection('nilai').where('kelasId','==',kelasId).get()
    ]);
    if(siswaSnap.empty){ box.innerHTML = '<div class="empty">Belum ada siswa terdaftar di kelas ini.</div>'; return; }

    const siswaList = [];
    siswaSnap.forEach(doc => siswaList.push({id:doc.id, ...doc.data()}));

    const rekapHadir = {};
    siswaList.forEach(s => rekapHadir[s.id] = {H:0,S:0,I:0,A:0});
    let jumlahPertemuan = 0;
    pertemuanSnap.forEach(doc => {
      const dp = doc.data();
      if(!tanggalDalamPeriode(dp.tanggal, periode)) return;
      jumlahPertemuan++;
      const keh = dp.kehadiran || {};
      siswaList.forEach(s => {
        const st = keh[s.id] || 'H';
        if(rekapHadir[s.id][st] !== undefined) rekapHadir[s.id][st]++;
      });
    });

    const nilaiMap = {};
    siswaList.forEach(s => nilaiMap[s.id] = {});
    nilaiSnap.forEach(doc => {
      const d2 = doc.data();
      if(!nilaiMilikPeriode(d2, periode)) return;
      if(!nilaiMap[d2.siswaId]) nilaiMap[d2.siswaId] = {};
      nilaiMap[d2.siswaId][d2.tp] = d2.nilai;
    });

    box.innerHTML = `
      <p class="hint" style="margin-bottom:10px;">Menampilkan data <b>${escapeHtml(labelPeriode(periode))}</b>. Masukkan NISN dan tanggal lahirmu untuk melihat rekap kehadiran &amp; nilai milikmu sendiri.</p>
      <div class="row" style="align-items:flex-end;">
        <div class="field" style="max-width:220px;margin-bottom:0;"><label>NISN</label><input type="text" id="cariNisn" maxlength="10" placeholder="10 digit NISN" autocomplete="off"></div>
        <div class="field" style="max-width:200px;margin-bottom:0;"><label>Tanggal Lahir</label><input type="date" id="cariLahir"></div>
        <button class="btn btn-solid btn-sm" id="btnCariSiswa">Cari</button>
      </div>
      <div id="hasilCariSiswa" style="margin-top:12px;"></div>
      <div id="hasilDataSiswa" style="margin-top:16px;"></div>`;

    const hasilCari = document.getElementById('hasilCariSiswa');
    const hasilData = document.getElementById('hasilDataSiswa');

    function cari(){
      hasilData.innerHTML = '';
      const nisn = document.getElementById('cariNisn').value.trim();
      const lahir = document.getElementById('cariLahir').value;
      if(!/^\d{10}$/.test(nisn)){ hasilCari.innerHTML = '<div class="empty">NISN harus 10 digit angka.</div>'; return; }
      if(!lahir){ hasilCari.innerHTML = '<div class="empty">Pilih tanggal lahir dahulu.</div>'; return; }
      const s = siswaList.find(x => x.nisn === nisn && x.tanggalLahir === lahir);
      if(!s){ hasilCari.innerHTML = '<div class="empty">NISN / tanggal lahir tidak cocok dengan data siswa di kelas ini.</div>'; return; }
      state.cariTerakhir = { nisn, lahir };
      hasilCari.innerHTML = '';
      tampilkanDataSendiri(s, rekapHadir[s.id], nilaiMap[s.id]||{}, jumlahPertemuan, hasilData);
    }
    document.getElementById('btnCariSiswa').addEventListener('click', cari);

    // kalau siswa ganti semester setelah berhasil mencari, tampilkan ulang otomatis
    if(state.cariTerakhir){
      document.getElementById('cariNisn').value = state.cariTerakhir.nisn;
      document.getElementById('cariLahir').value = state.cariTerakhir.lahir;
      cari();
    }

    function tampilkanDataSendiri(s, r, nilaiSiswa, jumlahPertemuan, target){
      const pct = jumlahPertemuan ? Math.round((r.H/jumlahPertemuan)*100) : 0;
      let total=0, count=0;
      let tpHtml = '';
      TP_LIST.forEach(tp => {
        const v = nilaiSiswa[tp];
        tpHtml += `<div class="list-item" style="text-align:center;padding:10px 4px;margin:0;"><div class="hint" style="margin:0;">${tp}</div><b>${v!==undefined && v!==null ? v : '-'}</b></div>`;
        if(v!==undefined && v!==null){ total+=Number(v); count++; }
      });
      const rataRata = count ? Math.round(total/count) : '-';
      target.innerHTML = `
        <div class="list-item">
          <h4 style="font-size:16px;">${escapeHtml(s.nama)}</h4>
          <div class="hint" style="margin:0;">${escapeHtml(labelPeriode(periode))}</div>
          <div class="row" style="margin:10px 0;">
            <div class="list-item" style="margin:0;padding:10px 14px;"><div class="hint" style="margin:0;">Hadir</div><b>${r.H}/${jumlahPertemuan}</b></div>
            <div class="list-item" style="margin:0;padding:10px 14px;"><div class="hint" style="margin:0;">% Hadir</div><b>${pct}%</b></div>
            <div class="list-item" style="margin:0;padding:10px 14px;"><div class="hint" style="margin:0;">S</div><b>${r.S}</b></div>
            <div class="list-item" style="margin:0;padding:10px 14px;"><div class="hint" style="margin:0;">I</div><b>${r.I}</b></div>
            <div class="list-item" style="margin:0;padding:10px 14px;"><div class="hint" style="margin:0;">A</div><b>${r.A}</b></div>
          </div>
          <div class="hint" style="margin-bottom:6px;">Nilai Asesmen Formatif</div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">${tpHtml}</div>
          <div class="list-item" style="margin-top:10px;padding:10px 14px;background:var(--bg-alt);"><div class="hint" style="margin:0;">Rata-rata</div><b style="font-size:18px;">${rataRata}</b></div>
        </div>`;
    }
  }catch(err){
    box.innerHTML = `<div class="empty">Gagal memuat. ${escapeHtml(err.message)}</div>`;
  }
}

async function renderRekap(kelasId, box, isAdmin, periode){
  box.innerHTML = '<div class="loading">Memuat data…</div>';
  try{
    const [siswaSnap, pertemuanSnap, nilaiSnap] = await Promise.all([
      db.collection('siswa').where('kelasId','==',kelasId).orderBy('nama').get(),
      db.collection('pertemuan').where('kelasId','==',kelasId).get(),
      db.collection('nilai').where('kelasId','==',kelasId).get()
    ]);
    if(siswaSnap.empty){ box.innerHTML = '<div class="empty">Belum ada siswa terdaftar di kelas ini.</div>'; return; }

    const siswaList = [];
    siswaSnap.forEach(doc => siswaList.push({id:doc.id, ...doc.data()}));

    const rekapHadir = {}; // siswaId -> {H,S,I,A}
    siswaList.forEach(s => rekapHadir[s.id] = {H:0,S:0,I:0,A:0});
    let jumlahPertemuan = 0;
    pertemuanSnap.forEach(doc => {
      const d = doc.data();
      if(!tanggalDalamPeriode(d.tanggal, periode)) return;
      jumlahPertemuan++;
      const keh = d.kehadiran || {};
      siswaList.forEach(s => {
        const st = keh[s.id] || 'H';
        if(rekapHadir[s.id][st] !== undefined) rekapHadir[s.id][st]++;
      });
    });

    const nilaiMap = {}; // siswaId -> {tp: nilai}
    siswaList.forEach(s => nilaiMap[s.id] = {});
    nilaiSnap.forEach(doc => {
      const d = doc.data();
      if(!nilaiMilikPeriode(d, periode)) return;
      if(!nilaiMap[d.siswaId]) nilaiMap[d.siswaId] = {};
      nilaiMap[d.siswaId][d.tp] = d.nilai;
    });

    let html = `<div class="hint" style="margin-bottom:10px;"><b>${escapeHtml(labelPeriode(periode))}</b> · Jumlah pertemuan tercatat: ${jumlahPertemuan}</div>`;
    html += '<div class="table-scroll"><table><thead><tr><th>No</th><th>Nama</th><th>Hadir</th><th>S</th><th>I</th><th>A</th><th>% Hadir</th>';
    TP_LIST.forEach(tp => html += `<th>${tp}</th>`);
    html += '<th>Rata-rata</th></tr></thead><tbody>';

    siswaList.forEach((s,i) => {
      const r = rekapHadir[s.id];
      const pct = jumlahPertemuan ? Math.round((r.H/jumlahPertemuan)*100) : 0;
      html += `<tr><td>${i+1}</td><td>${escapeHtml(s.nama)}</td><td>${r.H}</td><td>${r.S}</td><td>${r.I}</td><td>${r.A}</td><td>${pct}%</td>`;
      const nilaiSiswa = nilaiMap[s.id] || {};
      let total=0, count=0;
      TP_LIST.forEach(tp => {
        const v = nilaiSiswa[tp];
        html += `<td>${v!==undefined && v!==null ? v : '-'}</td>`;
        if(v!==undefined && v!==null){ total+=Number(v); count++; }
      });
      html += `<td><b>${count ? Math.round(total/count) : '-'}</b></td>`;
      html += '</tr>';
    });
    html += '</tbody></table></div>';
    box.innerHTML = html;

    if(isAdmin){
      const kelasInfo = state.kelasSelectCache[kelasId] || state.adminKelasCache.find(k => k.id === kelasId) || {nama:'kelas'};
      state.lastRekap = {
        kelasNama: kelasInfo.nama, siswaList, rekapHadir, jumlahPertemuan, nilaiMap,
        periode, tahunAjaran: periode.tahunAjaran, semester: periode.semester
      };
      const btnDownload = document.getElementById('btnDownloadRekap');
      if(btnDownload) btnDownload.disabled = false;
    }
  }catch(err){
    box.innerHTML = `<div class="empty">Gagal memuat rekap. ${escapeHtml(err.message)}</div>`;
  }
}

function downloadRekapCSV(){
  const r = state.lastRekap;
  if(!r) return;
  const header = ['No','Nama','Hadir','S','I','A','% Hadir', ...TP_LIST, 'Rata-rata'];
  const rows = [header];
  r.siswaList.forEach((s,i) => {
    const rh = r.rekapHadir[s.id];
    const pct = r.jumlahPertemuan ? Math.round((rh.H/r.jumlahPertemuan)*100) : 0;
    const nilaiSiswa = r.nilaiMap[s.id] || {};
    let total=0, count=0;
    const nilaiCols = TP_LIST.map(tp => {
      const v = nilaiSiswa[tp];
      if(v!==undefined && v!==null){ total+=Number(v); count++; return v; }
      return '';
    });
    const rataRata = count ? Math.round(total/count) : '';
    rows.push([i+1, s.nama, rh.H, rh.S, rh.I, rh.A, pct, ...nilaiCols, rataRata]);
  });

  const kode = r.periode ? '-' + kodePeriode(r.periode) : '';
  const namaFile = `rekap-${r.kelasNama.replace(/\s+/g,'_')}${kode}.xlsx`;

  if(typeof XLSX === 'undefined'){
    // fallback ke CSV kalau library Excel gagal dimuat (mis. tidak ada koneksi internet)
    const csv = rows.map(row => row.map(cell => {
      const val = String(cell ?? '');
      return /[;"\n]/.test(val) ? '"' + val.replaceAll('"','""') + '"' : val;
    }).join(';')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], {type:'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = namaFile.replace('.xlsx','.csv');
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return;
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    {wch:4}, {wch:30}, {wch:7}, {wch:5}, {wch:5}, {wch:5}, {wch:9},
    ...TP_LIST.map(()=>({wch:6})), {wch:10}
  ];
  const wb = XLSX.utils.book_new();
  const namaSheet = `${r.kelasNama} ${r.semester || ''}`.trim().replace(/[\\\/\?\*\[\]:]/g,'-');
  XLSX.utils.book_append_sheet(wb, ws, namaSheet.substring(0,31) || 'Rekap');
  XLSX.writeFile(wb, namaFile);
}
document.getElementById('btnDownloadRekap').addEventListener('click', downloadRekapCSV);

/* ---------------- ADMIN: shell ---------------- */
document.getElementById('btnShowAdmin').addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('publicApp').classList.add('hidden');
  document.getElementById('adminApp').classList.remove('hidden');
});
function backToPublic(){
  document.getElementById('adminApp').classList.add('hidden');
  document.getElementById('publicApp').classList.remove('hidden');
  showPublicView('viewKelasPublik');
  loadKelasPublik();
}
document.getElementById('crumbAdminBack').addEventListener('click', backToPublic);
document.getElementById('crumbAdminBack2').addEventListener('click', backToPublic);

auth.onAuthStateChanged(user => {
  if(user){
    document.getElementById('viewLogin').classList.add('hidden');
    document.getElementById('viewDashboard').classList.remove('hidden');
    document.getElementById('adminWhoami').textContent = user.email;
    loadKelasAdmin();
    loadKelasSelects();
    kosongkanFormJurnal();
    muatPengaturan(user.uid);
  } else {
    document.getElementById('viewLogin').classList.remove('hidden');
    document.getElementById('viewDashboard').classList.add('hidden');
  }
});

document.getElementById('btnLogin').addEventListener('click', async () => {
  const email = document.getElementById('adminEmail').value.trim();
  const pass = document.getElementById('adminPassword').value;
  const banner = document.getElementById('loginBanner');
  if(CONFIG_BELUM_DIISI){ bannerErr(banner, 'Konfigurasi Firebase belum diisi di absensi.html.'); return; }
  try{ await auth.signInWithEmailAndPassword(email, pass); }
  catch(err){ bannerErr(banner, 'Login gagal: ' + escapeHtml(err.message)); }
});
document.getElementById('btnLogout').addEventListener('click', () => auth.signOut());

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    ['kelas','absen','nilai','rekap','pengumuman','fileumum','jurnal','pengunjung','pengaturan','backup'].forEach(t => {
      document.getElementById('tab'+capitalize(t)).classList.toggle('hidden', t !== btn.dataset.tab);
    });
    if(btn.dataset.tab === 'jurnal') loadJurnalBulan();
    if(btn.dataset.tab === 'pengumuman') muatPengumuman();
    if(btn.dataset.tab === 'fileumum') muatInfoFileUmum();
    if(btn.dataset.tab === 'pengunjung') loadStatistikPengunjung();
  });
});
function capitalize(s){ return s.charAt(0).toUpperCase()+s.slice(1); }

/* ---------------- ADMIN: Kelas & Siswa ---------------- */
async function loadKelasAdmin(){
  const box = document.getElementById('kelasAdminList');
  const selTA = document.getElementById('adminFilterTA');
  box.innerHTML = '<div class="loading">Memuat…</div>';
  try{
    const snap = await db.collection('kelas_absensi').orderBy('jenjang').orderBy('urutan').get();
    state.adminKelasCache = [];
    snap.forEach(doc => state.adminKelasCache.push({id:doc.id, ...doc.data()}));

    if(!state.adminFilterTA) state.adminFilterTA = periodeHariIni().tahunAjaran;
    selTA.innerHTML = `<option value="semua" ${state.adminFilterTA==='semua'?'selected':''}>Semua tahun ajaran</option>`
      + opsiTahunAjaran(state.adminFilterTA, state.adminKelasCache.map(taKelas));

    if(snap.empty){ box.innerHTML = '<div class="empty">Belum ada kelas. Klik "+ Tambah Kelas".</div>'; return; }
    const list = state.adminFilterTA === 'semua'
      ? state.adminKelasCache
      : state.adminKelasCache.filter(k => taKelas(k) === state.adminFilterTA);
    if(!list.length){ box.innerHTML = '<div class="empty">Belum ada kelas untuk tahun ajaran ini. Klik "+ Tambah Kelas".</div>'; return; }

    box.innerHTML = '';
    list.forEach(d => {
      const item = document.createElement('div');
      item.className = 'list-item';
      item.innerHTML = `
        <div class="list-item-head">
          <div>
            <h4>${escapeHtml(d.nama)} <span class="badge ${d.aktif?'badge-h':'badge-a'}">${d.aktif?'Aktif':'Nonaktif'}</span></h4>
            <div class="meta">TA ${escapeHtml(taKelas(d))} · Jenjang ${escapeHtml(d.jenjang)} · urutan ${d.urutan ?? '-'}</div>
          </div>
          <div>
            <button class="icon-btn" data-act="siswa">Kelola Siswa</button>
            <button class="icon-btn" data-act="edit">Edit</button>
            <button class="icon-btn danger" data-act="hapus">Hapus</button>
          </div>
        </div>`;
      item.querySelector('[data-act="edit"]').addEventListener('click', () => openKelasModal(d.id, d));
      item.querySelector('[data-act="hapus"]').addEventListener('click', () => hapusKelas(d.id, d.nama));
      item.querySelector('[data-act="siswa"]').addEventListener('click', () => openSiswaModal(d.id, d));
      box.appendChild(item);
    });
  }catch(err){
    box.innerHTML = `<div class="empty">Gagal memuat. ${escapeHtml(err.message)}</div>`;
  }
}
document.getElementById('adminFilterTA').addEventListener('change', (e) => { state.adminFilterTA = e.target.value; loadKelasAdmin(); });

document.getElementById('btnTambahKelas').addEventListener('click', () => openKelasModal(null, {}));
document.getElementById('btnUrutkanKelas').addEventListener('click', urutkanKelasAZ);

async function urutkanKelasAZ(){
  const btn = document.getElementById('btnUrutkanKelas');
  btn.disabled = true; btn.textContent = 'Mengurutkan…';
  try{
    const snap = await db.collection('kelas_absensi').get();
    const list = [];
    snap.forEach(doc => list.push({id:doc.id, ...doc.data()}));
    // urutkan alfabetis dalam masing-masing jenjang (X, XI, XII), terpisah per tahun ajaran
    const jenjangOrder = {X:1, XI:2, XII:3};
    list.sort((a,b) => {
      const ja = jenjangOrder[a.jenjang] || 9;
      const jb = jenjangOrder[b.jenjang] || 9;
      if(ja !== jb) return ja - jb;
      return a.nama.localeCompare(b.nama, 'id', {numeric:true, sensitivity:'base'});
    });
    const batch = db.batch();
    let counter = {};
    list.forEach(k => {
      const kunci = `${taKelas(k)}|${k.jenjang}`;
      counter[kunci] = (counter[kunci] || 0) + 1;
      batch.update(db.collection('kelas_absensi').doc(k.id), { urutan: counter[kunci] });
    });
    await batch.commit();
    loadKelasAdmin();
    loadKelasSelects();
  }catch(err){
    alert('Gagal mengurutkan: ' + err.message);
  }finally{
    btn.disabled = false; btn.textContent = 'Urutkan A-Z';
  }
}

function openKelasModal(id, d){
  state.editKelasId = id;
  const taAwal = id ? taKelas(d)
    : (state.adminFilterTA && state.adminFilterTA !== 'semua' ? state.adminFilterTA : periodeHariIni().tahunAjaran);
  renderModal(`
    <h3>${id ? 'Edit' : 'Tambah'} Kelas</h3>
    <div class="field"><label>Tahun Ajaran</label>
      <select id="mKelasTA">${opsiTahunAjaran(taAwal, state.adminKelasCache.map(taKelas))}</select></div>
    <div class="field"><label>Nama Kelas</label>
      <input type="text" id="mKelasNama" value="${escapeHtml(d.nama||'')}" placeholder="Contoh: XII A 1.1"></div>
    <div class="field"><label>Jenjang</label>
      <select id="mKelasJenjang">
        <option value="X" ${d.jenjang==='X'?'selected':''}>X</option>
        <option value="XI" ${d.jenjang==='XI'?'selected':''}>XI</option>
        <option value="XII" ${d.jenjang==='XII'?'selected':''}>XII</option>
      </select></div>
    <div class="field"><label>Urutan tampil</label>
      <input type="number" id="mKelasUrutan" value="${d.urutan ?? 1}"></div>
    <div class="field"><label><input type="checkbox" id="mKelasAktif" ${d.aktif!==false?'checked':''} style="width:auto;margin-right:8px;">Tampilkan ke publik (aktif)</label></div>
    <div id="mKelasBanner"></div>
    <div class="row">
      <button class="btn btn-solid" id="mKelasSimpan">Simpan</button>
      <button class="btn btn-outline" id="mCancel">Batal</button>
    </div>`);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  document.getElementById('mKelasSimpan').addEventListener('click', simpanKelas);
}

async function simpanKelas(){
  const banner = document.getElementById('mKelasBanner');
  const nama = document.getElementById('mKelasNama').value.trim();
  if(!nama){ bannerErr(banner, 'Nama kelas wajib diisi.'); return; }
  const payload = {
    nama,
    jenjang: document.getElementById('mKelasJenjang').value,
    urutan: Number(document.getElementById('mKelasUrutan').value) || 1,
    aktif: document.getElementById('mKelasAktif').checked,
    tahunAjaran: document.getElementById('mKelasTA').value
  };
  try{
    if(state.editKelasId) await db.collection('kelas_absensi').doc(state.editKelasId).update(payload);
    else await db.collection('kelas_absensi').add(payload);
    closeModal(); loadKelasAdmin(); loadKelasSelects();
  }catch(err){ bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message)); }
}

async function hapusKelas(id, nama){
  if(!confirm(`Hapus kelas "${nama}"? Data siswa/absensi/nilai terkait tidak otomatis ikut terhapus.`)) return;
  try{ await db.collection('kelas_absensi').doc(id).delete(); loadKelasAdmin(); loadKelasSelects(); }
  catch(err){ alert('Gagal menghapus: ' + err.message); }
}

function openSiswaModal(kelasId, kelasData){
  const opsiSalin = state.adminKelasCache
    .filter(k => k.id !== kelasId)
    .sort((a,b) => taKelas(b).localeCompare(taKelas(a)))
    .map(k => `<option value="${k.id}">${escapeHtml(taKelas(k))} · ${escapeHtml(k.jenjang)} · ${escapeHtml(k.nama)}</option>`)
    .join('');
  renderModal(`
    <h3>Kelola Siswa — ${escapeHtml(kelasData.nama)} <span class="hint">(TA ${escapeHtml(taKelas(kelasData))})</span></h3>
    <div class="row" style="margin-bottom:10px;">
      <button class="btn btn-outline btn-sm" id="mBersihkanData">Bersihkan Data Siswa</button>
    </div>
    <div id="mBersihBanner"></div>
    <div id="siswaListWrap"><div class="loading">Memuat…</div></div>
    <hr style="border:none;border-top:1px solid var(--line);margin:18px 0;">
    <p class="hint"><b>Salin Siswa dari Kelas Lain</b> — untuk tahun ajaran baru: salin daftar siswa (nama, L/P, NISN, tanggal lahir) dari kelas tahun lalu ke kelas ini, tanpa input ulang. Siswa yang namanya sudah ada di kelas ini dilewati. Kelas asal beserta absensi &amp; nilainya <b>tidak berubah</b>.</p>
    <div class="row" style="align-items:flex-end;margin-bottom:8px;">
      <div class="field" style="flex:1;min-width:200px;margin-bottom:0;"><select id="mSalinDari"><option value="">— pilih kelas asal —</option>${opsiSalin}</select></div>
      <button class="btn btn-outline btn-sm" id="mSalinBtn">Salin Siswa</button>
    </div>
    <div id="mSalinBanner"></div>
    <hr style="border:none;border-top:1px solid var(--line);margin:18px 0;">
    <p class="hint"><b>Update Data Siswa yang Sudah Terdaftar</b> — untuk mengisi NISN &amp; Tanggal Lahir siswa yang sudah ada di daftar (tanpa membuat duplikat). Sistem mencocokkan berdasarkan <b>nama persis sama</b> dengan yang sudah terdaftar. Paste dari Excel urutan kolom <b>Nama | L/P | NISN | Tanggal Lahir (YYYY-MM-DD)</b> — kolom L/P boleh dikosongkan kalau tidak mau diubah.</p>
    <div class="field"><textarea id="mSiswaUpdate" placeholder="Affan Faezha Alfattah	L	0108745362	2010-07-03
Andi Bau Tenri Batari	P	0104882781	2010-02-07"></textarea></div>
    <div id="mSiswaUpdateBanner"></div>
    <div class="row" style="margin-bottom:18px;">
      <button class="btn btn-gold btn-sm" id="mSiswaUpdateBtn">Update Data yang Cocok</button>
    </div>
    <hr style="border:none;border-top:1px solid var(--line);margin:18px 0;">
    <p class="hint"><b>Tambah Siswa Baru</b> — untuk siswa yang belum ada sama sekali di daftar. Format kolom sama seperti di atas.</p>
    <div class="field"><textarea id="mSiswaBulk" placeholder="Ahmad Fauzan	L	0108745362	2010-07-03
Siti Aisyah	P	0104882781	2010-02-07"></textarea></div>
    <div id="mSiswaBanner"></div>
    <div class="row">
      <button class="btn btn-gold btn-sm" id="mSiswaTambahBulk">+ Tambahkan Daftar Ini</button>
      <button class="btn btn-outline btn-sm" id="mCancel">Tutup</button>
    </div>`);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  document.getElementById('mSiswaTambahBulk').addEventListener('click', () => tambahSiswaBulk(kelasId));
  document.getElementById('mSiswaUpdateBtn').addEventListener('click', () => updateSiswaBulk(kelasId));
  document.getElementById('mBersihkanData').addEventListener('click', () => bersihkanDataSiswa(kelasId));
  document.getElementById('mSalinBtn').addEventListener('click', () => salinSiswaDariKelas(kelasId));
  loadSiswaList(kelasId);
}

async function salinSiswaDariKelas(kelasId){
  const banner = document.getElementById('mSalinBanner');
  const dariId = document.getElementById('mSalinDari').value;
  if(!dariId){ bannerErr(banner, 'Pilih kelas asal dahulu.'); return; }
  const asal = state.adminKelasCache.find(k => k.id === dariId);
  if(!confirm(`Salin semua siswa dari "${asal ? asal.nama : 'kelas asal'}" ke kelas ini? Kelas asal tidak berubah.`)) return;
  const btn = document.getElementById('mSalinBtn');
  btn.disabled = true; btn.textContent = 'Menyalin…';
  try{
    const [srcSnap, dstSnap] = await Promise.all([
      db.collection('siswa').where('kelasId','==',dariId).orderBy('nama').get(),
      db.collection('siswa').where('kelasId','==',kelasId).get()
    ]);
    if(srcSnap.empty){ bannerErr(banner, 'Kelas asal belum punya siswa.'); return; }
    const sudahAda = new Set();
    dstSnap.forEach(doc => sudahAda.add(normNama(doc.data().nama)));
    let urutan = dstSnap.size + 1;
    const batch = db.batch();
    let jumlahDisalin = 0, jumlahDilewati = 0;
    srcSnap.forEach(doc => {
      const d = doc.data();
      if(sudahAda.has(normNama(d.nama))){ jumlahDilewati++; return; }
      batch.set(db.collection('siswa').doc(), {
        kelasId, nama: d.nama || '', jk: d.jk || '', nisn: d.nisn || '', tanggalLahir: d.tanggalLahir || '', urutan: urutan++
      });
      jumlahDisalin++;
    });
    if(jumlahDisalin > 0) await batch.commit();
    bannerOk(banner, `${jumlahDisalin} siswa disalin${jumlahDilewati ? `, ${jumlahDilewati} dilewati karena sudah ada` : ''}. Hapus siswa yang tidak naik/pindah kelas lewat tombol Hapus di daftar.`);
    loadSiswaList(kelasId);
  }catch(err){
    bannerErr(banner, 'Gagal menyalin: ' + escapeHtml(err.message));
  }finally{
    btn.disabled = false; btn.textContent = 'Salin Siswa';
  }
}

async function updateSiswaBulk(kelasId){
  const banner = document.getElementById('mSiswaUpdateBanner');
  const raw = document.getElementById('mSiswaUpdate').value.trim();
  if(!raw){ bannerErr(banner, 'Tulis minimal 1 baris data.'); return; }
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const btn = document.getElementById('mSiswaUpdateBtn');
  btn.disabled = true; btn.textContent = 'Memproses…';
  try{
    const snap = await db.collection('siswa').where('kelasId','==',kelasId).get();
    // peta nama (dinormalisasi: lowercase + trim spasi berlebih) -> daftar dokumen dengan nama itu
    const petaNama = {};
    snap.forEach(doc => {
      const key = (doc.data().nama || '').trim().toLowerCase().replace(/\s+/g,' ');
      if(!petaNama[key]) petaNama[key] = [];
      petaNama[key].push({ id: doc.id, ...doc.data() });
    });

    const batch = db.batch();
    let jumlahDiupdate = 0;
    const tidakDitemukan = [];
    const duplikatNama = [];
    const formatSalah = [];

    lines.forEach(line => {
      const parts = line.includes('\t') ? line.split('\t') : line.split(',');
      const nama = (parts[0]||'').trim();
      const jk = (parts[1]||'').trim().toUpperCase();
      const nisn = (parts[2]||'').trim();
      const tanggalLahir = (parts[3]||'').trim();
      if(!nama) return;

      if(!/^\d{10}$/.test(nisn) || !/^\d{4}-\d{2}-\d{2}$/.test(tanggalLahir)){
        formatSalah.push(nama);
        return;
      }

      const key = nama.toLowerCase().replace(/\s+/g,' ');
      const cocok = petaNama[key];
      if(!cocok || cocok.length === 0){
        tidakDitemukan.push(nama);
        return;
      }
      if(cocok.length > 1){
        duplikatNama.push(nama);
        return;
      }

      const payload = { nisn, tanggalLahir };
      if(jk === 'L' || jk === 'P') payload.jk = jk;
      batch.update(db.collection('siswa').doc(cocok[0].id), payload);
      jumlahDiupdate++;
    });

    if(jumlahDiupdate > 0) await batch.commit();

    let msg = `${jumlahDiupdate} siswa berhasil diupdate.`;
    if(formatSalah.length) msg += `<br><b>Format NISN/Tanggal Lahir salah, dilewati:</b> ${formatSalah.map(escapeHtml).join(', ')}`;
    if(tidakDitemukan.length) msg += `<br><b>Nama tidak ditemukan di kelas ini (cek ejaan):</b> ${tidakDitemukan.map(escapeHtml).join(', ')}`;
    if(duplikatNama.length) msg += `<br><b>Ada lebih dari 1 siswa dengan nama sama persis, dilewati (update manual satu-satu):</b> ${duplikatNama.map(escapeHtml).join(', ')}`;
    bannerOk(banner, msg);
    if(jumlahDiupdate > 0) loadSiswaList(kelasId);
  }catch(err){
    bannerErr(banner, 'Gagal update: ' + escapeHtml(err.message));
  }finally{
    btn.disabled = false; btn.textContent = 'Update Data yang Cocok';
  }
}

async function bersihkanDataSiswa(kelasId){
  const banner = document.getElementById('mBersihBanner');
  const btn = document.getElementById('mBersihkanData');
  btn.disabled = true; btn.textContent = 'Membersihkan…';
  try{
    const snap = await db.collection('siswa').where('kelasId','==',kelasId).get();
    const batch = db.batch();
    let jumlahDiperbaiki = 0;
    const namaBersih = [];
    snap.forEach(doc => {
      const d = doc.data();
      let nama = d.nama || '';
      let jk = d.jk || '';
      let berubah = false;
      // pisahkan tab/spasi ganda / "(L)"-"(P)" / L-P yang nempel di akhir nama
      const match = nama.match(/^(.*?)[\t]+([LP])$/)
        || nama.match(/^(.*?)\s*\(([LP])\)\s*$/)
        || nama.match(/^(.*?)\s+([LP])$/);
      if(match && (!jk || jk==='')){
        nama = match[1].trim();
        jk = match[2];
        berubah = true;
      } else if(nama.includes('\t')){
        nama = nama.replace(/\t+/g,' ').trim();
        berubah = true;
      }
      if(berubah){
        jumlahDiperbaiki++;
        batch.update(db.collection('siswa').doc(doc.id), { nama, jk });
      }
      namaBersih.push(nama.toUpperCase());
    });
    if(jumlahDiperbaiki > 0) await batch.commit();

    // deteksi duplikat (nama sama persis setelah dibersihkan)
    const hitung = {};
    namaBersih.forEach(n => { hitung[n] = (hitung[n]||0)+1; });
    const duplikat = Object.keys(hitung).filter(n => hitung[n] > 1);

    let msg = `${jumlahDiperbaiki} nama diperbaiki (tab dihapus, L/P dipisahkan).`;
    if(duplikat.length){
      msg += ` <br><b>Ditemukan nama duplikat, cek manual:</b> ${duplikat.map(escapeHtml).join(', ')}`;
    }
    bannerOk(banner, msg);
    loadSiswaList(kelasId);
  }catch(err){
    bannerErr(banner, 'Gagal membersihkan: ' + escapeHtml(err.message));
  }finally{
    btn.disabled = false; btn.textContent = 'Bersihkan Data Siswa';
  }
}

async function loadSiswaList(kelasId){
  const wrap = document.getElementById('siswaListWrap');
  try{
    const snap = await db.collection('siswa').where('kelasId','==',kelasId).orderBy('nama').get();
    if(snap.empty){ wrap.innerHTML = '<div class="empty">Belum ada siswa.</div>'; return; }
    let html = '';
    let jumlahBelumLengkap = 0;
    snap.forEach(doc => {
      const d = doc.data();
      const nisnValid = /^\d{10}$/.test(d.nisn || '');
      const lahirValid = /^\d{4}-\d{2}-\d{2}$/.test(d.tanggalLahir || '');
      const belumLengkap = !nisnValid || !lahirValid;
      if(belumLengkap) jumlahBelumLengkap++;
      const styleBaris = belumLengkap
        ? 'padding:10px 14px;border-color:#e8b4ab;background:#fbeae7;'
        : 'padding:10px 14px;';
      const labelNisn = nisnValid ? escapeHtml(d.nisn) : '<b style="color:var(--red);">belum diisi/tidak valid</b>';
      const labelLahir = lahirValid ? escapeHtml(d.tanggalLahir) : '<b style="color:var(--red);">belum diisi</b>';
      const badgePeringatan = belumLengkap
        ? ' <span class="badge badge-a" style="background:var(--red);color:#fff;">Perlu Dilengkapi</span>'
        : '';
      html += `<div class="list-item" style="${styleBaris}">
        <div class="list-item-head">
          <div style="font-size:13.5px;"><b>${escapeHtml(d.nama)}</b>${badgePeringatan} <span class="hint">(${escapeHtml(d.jk||'-')}) &middot; NISN: ${labelNisn} &middot; Lahir: ${labelLahir}</span></div>
          <div>
            <button class="icon-btn" data-act="edit" data-id="${doc.id}" data-nama="${escapeHtml(d.nama)}" data-jk="${escapeHtml(d.jk||'')}" data-nisn="${escapeHtml(d.nisn||'')}" data-lahir="${escapeHtml(d.tanggalLahir||'')}">Edit</button>
            <button class="icon-btn danger" data-act="hapus" data-id="${doc.id}">Hapus</button>
          </div>
        </div></div>`;
    });
    const ringkasan = jumlahBelumLengkap > 0
      ? `<div class="hint" style="margin-bottom:10px;color:var(--red);font-weight:700;">⚠️ ${jumlahBelumLengkap} siswa di kelas ini belum lengkap NISN/Tanggal Lahir (ditandai merah di bawah) — mereka belum bisa akses cek nilai atau ikut ujian sebelum dilengkapi.</div>`
      : `<div class="hint" style="margin-bottom:10px;color:var(--green-deep);">✓ Semua siswa di kelas ini sudah lengkap NISN &amp; Tanggal Lahir.</div>`;
    wrap.innerHTML = ringkasan + html;
    wrap.querySelectorAll('[data-act="hapus"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if(!confirm('Hapus siswa ini?')) return;
        await db.collection('siswa').doc(btn.dataset.id).delete();
        loadSiswaList(kelasId);
      });
    });
    wrap.querySelectorAll('[data-act="edit"]').forEach(btn => {
      btn.addEventListener('click', () => openEditSiswaMini(btn.dataset.id, btn.dataset.nama, btn.dataset.jk, btn.dataset.nisn, btn.dataset.lahir, kelasId));
    });
  }catch(err){
    wrap.innerHTML = `<div class="empty">Gagal memuat. ${escapeHtml(err.message)}</div>`;
  }
}

function openEditSiswaMini(siswaId, nama, jk, nisn, tanggalLahir, kelasId){
  const wrap = document.getElementById('siswaListWrap');
  const existing = wrap.querySelector('.edit-siswa-box');
  if(existing) existing.remove();

  const editBox = document.createElement('div');
  editBox.className = 'list-item edit-siswa-box';
  editBox.style.background = 'var(--bg-alt)';
  editBox.innerHTML = `
    <div class="field" style="margin-bottom:8px;"><label>Nama</label><input type="text" class="editSiswaNamaInput" value="${escapeHtml(nama)}"></div>
    <div class="row">
      <div class="field" style="margin-bottom:8px;max-width:100px;"><label>L/P</label>
        <select class="editSiswaJkInput">
          <option value="" ${jk===''?'selected':''}>-</option>
          <option value="L" ${jk==='L'?'selected':''}>L</option>
          <option value="P" ${jk==='P'?'selected':''}>P</option>
        </select></div>
      <div class="field" style="margin-bottom:8px;max-width:160px;"><label>NISN</label><input type="text" class="editSiswaNisnInput" value="${escapeHtml(nisn)}" maxlength="10"></div>
      <div class="field" style="margin-bottom:8px;max-width:170px;"><label>Tanggal Lahir</label><input type="date" class="editSiswaLahirInput" value="${escapeHtml(tanggalLahir)}"></div>
    </div>
    <div id="editSiswaBanner"></div>
    <div class="row">
      <button class="btn btn-solid btn-sm" data-act="simpan-edit">Simpan</button>
      <button class="btn btn-outline btn-sm" data-act="batal-edit">Batal</button>
    </div>`;
  // tampilkan form edit tepat di bawah kartu siswa yang diklik
  const tombolAsal = wrap.querySelector(`[data-act="edit"][data-id="${siswaId}"]`);
  const kartuAsal = tombolAsal ? tombolAsal.closest('.list-item') : null;
  if(kartuAsal) kartuAsal.insertAdjacentElement('afterend', editBox);
  else wrap.prepend(editBox);
  editBox.scrollIntoView({behavior:'smooth', block:'center'});
  const inputNama = editBox.querySelector('.editSiswaNamaInput');
  const inputJk = editBox.querySelector('.editSiswaJkInput');
  const inputNisn = editBox.querySelector('.editSiswaNisnInput');
  const inputLahir = editBox.querySelector('.editSiswaLahirInput');
  const banner = editBox.querySelector('#editSiswaBanner');

  editBox.querySelector('[data-act="batal-edit"]').addEventListener('click', () => loadSiswaList(kelasId));
  editBox.querySelector('[data-act="simpan-edit"]').addEventListener('click', async () => {
    const namaBaru = inputNama.value.trim();
    const jkBaru = inputJk.value;
    const nisnBaru = inputNisn.value.trim();
    const lahirBaru = inputLahir.value;
    if(!namaBaru){ bannerErr(banner, 'Nama tidak boleh kosong.'); return; }
    if(nisnBaru && !/^\d{10}$/.test(nisnBaru)){ bannerErr(banner, 'NISN harus 10 digit angka.'); return; }
    try{
      await db.collection('siswa').doc(siswaId).update({ nama: namaBaru, jk: jkBaru, nisn: nisnBaru, tanggalLahir: lahirBaru });
      loadSiswaList(kelasId);
    }catch(err){
      bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message));
    }
  });
}

async function tambahSiswaBulk(kelasId){
  const banner = document.getElementById('mSiswaBanner');
  const raw = document.getElementById('mSiswaBulk').value.trim();
  if(!raw){ bannerErr(banner, 'Tulis minimal 1 baris data.'); return; }
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  try{
    const existingSnap = await db.collection('siswa').where('kelasId','==',kelasId).get();
    let urutan = existingSnap.size + 1;
    const batch = db.batch();
    let dilewati = [];
    let jumlahOk = 0;
    lines.forEach(line => {
      const parts = line.includes('\t') ? line.split('\t') : line.split(',');
      const nama = (parts[0]||'').trim();
      const jk = (parts[1]||'').trim().toUpperCase();
      const nisn = (parts[2]||'').trim();
      const tanggalLahir = (parts[3]||'').trim();
      if(!nama) return;
      if(!/^\d{10}$/.test(nisn)){ dilewati.push(`${nama} (NISN harus 10 digit angka)`); return; }
      if(!/^\d{4}-\d{2}-\d{2}$/.test(tanggalLahir)){ dilewati.push(`${nama} (format tanggal lahir salah, pakai YYYY-MM-DD)`); return; }
      const ref = db.collection('siswa').doc();
      batch.set(ref, { kelasId, nama, jk: (jk==='L'||jk==='P') ? jk : '', nisn, tanggalLahir, urutan: urutan++ });
      jumlahOk++;
    });
    await batch.commit();
    document.getElementById('mSiswaBulk').value = '';
    let msg = `${jumlahOk} siswa ditambahkan.`;
    if(dilewati.length) msg += `<br><b>Dilewati (perlu diperbaiki manual):</b> ${dilewati.map(escapeHtml).join('; ')}`;
    bannerOk(banner, msg);
    loadSiswaList(kelasId);
  }catch(err){
    bannerErr(banner, 'Gagal menambahkan: ' + escapeHtml(err.message));
  }
}

/* ---------------- ADMIN: shared kelas selects ---------------- */
async function loadKelasSelects(){
  try{
    const snap = await db.collection('kelas_absensi').orderBy('jenjang').orderBy('urutan').get();
    const list = [];
    snap.forEach(doc => list.push({id:doc.id, ...doc.data()}));
    state.kelasSelectCache = {};
    list.forEach(k => { state.kelasSelectCache[k.id] = k; });
    // tahun ajaran terbaru di atas; di dalamnya tetap urut jenjang & urutan
    list.sort((a,b) => taKelas(b).localeCompare(taKelas(a)));
    const optsBody = list.map(d =>
      `<option value="${d.id}">${escapeHtml(taKelas(d))} · ${escapeHtml(d.jenjang)} · ${escapeHtml(d.nama)}</option>`);
    ['selectKelasAbsen','selectKelasNilai','selectKelasRekap'].forEach(id => {
      document.getElementById(id).innerHTML = '<option value="">— pilih kelas —</option>' + optsBody.join('');
    });
    const jSel = document.getElementById('jKelasSumber');
    if(jSel) jSel.innerHTML = '<option value="">— tanpa data absensi —</option>' + optsBody.join('');
  }catch(err){ /* silent */ }
}

/* ---------------- ADMIN: Ambil Absensi ---------------- */
document.getElementById('tanggalAbsen').valueAsDate = new Date();
document.getElementById('btnMuatAbsen').addEventListener('click', muatAbsen);

async function muatAbsen(){
  const kelasId = document.getElementById('selectKelasAbsen').value;
  const tanggal = document.getElementById('tanggalAbsen').value;
  const box = document.getElementById('absenForm');
  const banner = document.getElementById('absenBanner');
  banner.innerHTML = '';
  if(!kelasId || !tanggal){ alert('Pilih kelas dan tanggal dahulu.'); return; }
  box.innerHTML = '<div class="loading">Memuat…</div>';
  try{
    const siswaSnap = await db.collection('siswa').where('kelasId','==',kelasId).orderBy('nama').get();
    if(siswaSnap.empty){ box.innerHTML = '<div class="empty">Belum ada siswa di kelas ini. Tambahkan lewat tab "Kelas & Siswa".</div>'; return; }
    const pertemuanId = `${kelasId}_${tanggal}`;
    const pertemuanDoc = await db.collection('pertemuan').doc(pertemuanId).get();
    const existing = pertemuanDoc.exists ? pertemuanDoc.data() : {kehadiran:{}, materi:''};

    const pTanggal = periodeDariTanggal(tanggal);
    const kelasInfo = state.kelasSelectCache[kelasId];
    const bedaTA = kelasInfo && taKelas(kelasInfo) !== pTanggal.tahunAjaran;
    let html = `<p class="hint" style="margin-bottom:12px;">Pertemuan ini masuk ke <b>${escapeHtml(labelPeriode(pTanggal))}</b>.${bedaTA ? ` <b style="color:var(--red);">Perhatian: kelas ini terdaftar untuk TA ${escapeHtml(taKelas(kelasInfo))}, sedangkan tanggalnya masuk TA ${escapeHtml(pTanggal.tahunAjaran)}. Cek lagi kelas/tanggalnya.</b>` : ''}</p>`;
    html += `<div class="field"><label>Materi/Kegiatan (opsional)</label><input type="text" id="fMateri" value="${escapeHtml(existing.materi||'')}" placeholder="Contoh: Qawaid Bilangan (Adad)"></div>`;
    siswaSnap.forEach(doc => {
      const d = doc.data();
      const st = (existing.kehadiran && existing.kehadiran[doc.id]) || 'H';
      html += `<div class="attend-row" data-siswa="${doc.id}">
        <span class="nm">${escapeHtml(d.nama)}</span>
        <div class="seg">
          <button data-v="H" class="${st==='H'?'active':''}">H</button>
          <button data-v="S" class="${st==='S'?'active':''}">S</button>
          <button data-v="I" class="${st==='I'?'active':''}">I</button>
          <button data-v="A" class="${st==='A'?'active':''}">A</button>
        </div>
      </div>`;
    });
    html += `<button class="btn btn-solid" id="btnSimpanAbsen" style="margin-top:14px;">Simpan Absensi</button>`;
    box.innerHTML = html;

    box.querySelectorAll('.attend-row').forEach(row => {
      row.querySelectorAll('.seg button').forEach(btn => {
        btn.addEventListener('click', () => {
          row.querySelectorAll('.seg button').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });
    });
    document.getElementById('btnSimpanAbsen').addEventListener('click', () => simpanAbsen(kelasId, tanggal, pertemuanId));
  }catch(err){
    box.innerHTML = `<div class="empty">Gagal memuat. ${escapeHtml(err.message)}</div>`;
  }
}

async function simpanAbsen(kelasId, tanggal, pertemuanId){
  const banner = document.getElementById('absenBanner');
  const materi = document.getElementById('fMateri').value.trim();
  const kehadiran = {};
  document.querySelectorAll('#absenForm .attend-row').forEach(row => {
    const siswaId = row.dataset.siswa;
    const active = row.querySelector('.seg button.active');
    kehadiran[siswaId] = active ? active.dataset.v : 'H';
  });
  try{
    await db.collection('pertemuan').doc(pertemuanId).set({ kelasId, tanggal, materi, kehadiran }, {merge:true});
    bannerOk(banner, 'Absensi tersimpan.');
  }catch(err){
    bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message));
  }
}

/* ---------------- ADMIN: Input Nilai ---------------- */
document.getElementById('btnMuatNilai').addEventListener('click', muatNilai);
document.getElementById('selectKelasNilai').addEventListener('change', (e) => {
  const k = state.kelasSelectCache[e.target.value];
  if(k) document.getElementById('selectSemesterNilai').value = semesterDefaultUntuk(taKelas(k));
  document.getElementById('nilaiForm').innerHTML = '<div class="empty">Pilih kelas, semester &amp; TP, lalu klik Muat.</div>';
});
document.getElementById('selectSemesterNilai').addEventListener('change', () => {
  document.getElementById('nilaiForm').innerHTML = '<div class="empty">Semester diganti — klik Muat.</div>';
});

async function muatNilai(){
  const kelasId = document.getElementById('selectKelasNilai').value;
  const tp = document.getElementById('selectTP').value;
  const box = document.getElementById('nilaiForm');
  const banner = document.getElementById('nilaiBanner');
  banner.innerHTML = '';
  if(!kelasId){ alert('Pilih kelas dahulu.'); return; }
  const periode = periodeDariPilihan(kelasId, 'selectSemesterNilai');
  box.innerHTML = '<div class="loading">Memuat…</div>';
  try{
    const siswaSnap = await db.collection('siswa').where('kelasId','==',kelasId).orderBy('nama').get();
    if(siswaSnap.empty){ box.innerHTML = '<div class="empty">Belum ada siswa di kelas ini.</div>'; return; }
    const nilaiSnap = await db.collection('nilai').where('kelasId','==',kelasId).where('tp','==',tp).get();
    const nilaiMap = {}; // siswaId -> {nilai, docId}
    nilaiSnap.forEach(doc => {
      const d = doc.data();
      if(!nilaiMilikPeriode(d, periode)) return;
      nilaiMap[d.siswaId] = { nilai: d.nilai, docId: doc.id };
    });

    let html = `<p class="hint" style="margin-bottom:12px;">Mengisi nilai <b>${escapeHtml(tp)}</b> untuk <b>${escapeHtml(labelPeriode(periode))}</b>.</p>`;
    siswaSnap.forEach(doc => {
      const d = doc.data();
      const ada = nilaiMap[doc.id];
      const v = ada ? ada.nilai : undefined;
      html += `<div class="attend-row" data-siswa="${doc.id}" data-sudah-ada="${ada ? '1' : '0'}" data-doc-id="${ada ? escapeHtml(ada.docId) : ''}">
        <span class="nm">${escapeHtml(d.nama)}</span>
        <div class="row" style="gap:8px;margin:0;">
          <input type="number" min="0" max="100" style="width:90px;padding:8px 10px;border:1.5px solid var(--line);border-radius:6px;" value="${v!==undefined?v:''}" placeholder="0-100">
          ${ada ? `<button type="button" class="icon-btn danger btn-hapus-nilai" data-siswa="${doc.id}">Hapus</button>` : ''}
        </div>
      </div>`;
    });
    html += `<button class="btn btn-solid" id="btnSimpanNilai" style="margin-top:14px;">Simpan Nilai ${tp} — ${escapeHtml(periode.semester)} ${escapeHtml(periode.tahunAjaran)}</button>`;
    box.innerHTML = html;
    document.getElementById('btnSimpanNilai').addEventListener('click', () => simpanNilaiBulk(kelasId, tp, periode));
    box.querySelectorAll('.btn-hapus-nilai').forEach(btn => {
      btn.addEventListener('click', async () => {
        const siswaId = btn.dataset.siswa;
        const row = box.querySelector(`.attend-row[data-siswa="${siswaId}"]`);
        const namaSiswa = row.querySelector('.nm').textContent;
        if(!confirm(`Hapus nilai ${tp} (${labelPeriode(periode)}) untuk "${namaSiswa}"? Tindakan ini langsung tersimpan, tidak perlu klik Simpan lagi.`)) return;
        try{
          const docId = row.dataset.docId || idDokNilai(kelasId, siswaId, tp, periode);
          await db.collection('nilai').doc(docId).delete();
          row.querySelector('input').value = '';
          row.dataset.sudahAda = '0';
          row.dataset.docId = '';
          btn.remove();
          bannerOk(banner, `Nilai ${namaSiswa} berhasil dihapus.`);
        }catch(err){
          bannerErr(banner, 'Gagal menghapus: ' + escapeHtml(err.message));
        }
      });
    });
  }catch(err){
    box.innerHTML = `<div class="empty">Gagal memuat. ${escapeHtml(err.message)}</div>`;
  }
}

async function simpanNilaiBulk(kelasId, tp, periode){
  const banner = document.getElementById('nilaiBanner');
  const rows = document.querySelectorAll('#nilaiForm .attend-row');
  try{
    const batch = db.batch();
    const tanggal = tanggalLokalHariIni();
    let jumlahDihapus = 0, jumlahDisimpan = 0;
    rows.forEach(row => {
      const siswaId = row.dataset.siswa;
      const input = row.querySelector('input');
      const val = input.value.trim();
      // pakai ID dokumen yang sudah ada kalau ada; kalau baru, ID sesuai periode
      const ref = db.collection('nilai').doc(row.dataset.docId || idDokNilai(kelasId, siswaId, tp, periode));
      if(val === ''){
        // field yang dikosongkan padahal sebelumnya sudah punya nilai -> hapus dari database
        if(row.dataset.sudahAda === '1'){ batch.delete(ref); jumlahDihapus++; }
        return;
      }
      batch.set(ref, {
        kelasId, siswaId, tp, nilai: Number(val), tanggal,
        tahunAjaran: periode.tahunAjaran, semester: periode.semester
      });
      jumlahDisimpan++;
    });
    await batch.commit();
    bannerOk(banner, `${jumlahDisimpan} nilai ${tp} (${escapeHtml(labelPeriode(periode))}) tersimpan${jumlahDihapus ? `, ${jumlahDihapus} nilai dihapus (field dikosongkan)` : ''}.`);
    muatNilai();
  }catch(err){
    bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message));
  }
}

/* ---------------- ADMIN: Rekap ---------------- */
function tampilkanRekapAdmin(){
  const kelasId = document.getElementById('selectKelasRekap').value;
  const box = document.getElementById('rekapAdminTable');
  if(kelasId){
    renderRekap(kelasId, box, true, periodeDariPilihan(kelasId, 'selectSemesterRekap'));
  } else {
    box.innerHTML = '<div class="empty">Pilih kelas untuk melihat rekap.</div>';
    state.lastRekap = null;
    document.getElementById('btnDownloadRekap').disabled = true;
  }
}
document.getElementById('selectKelasRekap').addEventListener('change', (e) => {
  const k = state.kelasSelectCache[e.target.value];
  if(k) document.getElementById('selectSemesterRekap').value = semesterDefaultUntuk(taKelas(k));
  tampilkanRekapAdmin();
});
document.getElementById('selectSemesterRekap').addEventListener('change', tampilkanRekapAdmin);

/* ---------------- ADMIN: Pengumuman ---------------- */
function toggleFieldSumberPengumuman(){
  const jenis = document.getElementById('pmJenis').value;
  const wrapSumber = document.getElementById('pmSumberWrap');
  const labelIsi = document.getElementById('pmIsiLabel');
  wrapSumber.classList.toggle('hidden', jenis !== 'hikmah');
  labelIsi.textContent = jenis === 'hikmah' ? 'Isi Kata Hikmah' : (jenis === 'info' ? 'Isi Info' : 'Isi Pengumuman');
}
document.getElementById('pmJenis').addEventListener('change', toggleFieldSumberPengumuman);

async function muatPengumuman(){
  const banner = document.getElementById('pengumumanBanner');
  banner.innerHTML = '';
  try{
    const doc = await db.collection('pengumuman').doc('ujian').get();
    const d = doc.exists ? doc.data() : {};
    document.getElementById('pmJenis').value = d.jenis || 'pengumuman';
    document.getElementById('pmJudul').value = d.judul || '';
    document.getElementById('pmIsi').value = d.isi || '';
    document.getElementById('pmSumber').value = d.sumber || '';
    document.getElementById('pmAktif').checked = !!d.aktif;
    toggleFieldSumberPengumuman();
  }catch(err){
    bannerErr(banner, 'Gagal memuat pengumuman: ' + escapeHtml(err.message));
  }
}

document.getElementById('btnSimpanPengumuman').addEventListener('click', async () => {
  const banner = document.getElementById('pengumumanBanner');
  const isi = document.getElementById('pmIsi').value.trim();
  if(!isi){ bannerErr(banner, 'Isi wajib diisi.'); return; }
  const payload = {
    jenis: document.getElementById('pmJenis').value,
    judul: document.getElementById('pmJudul').value.trim(),
    isi,
    sumber: document.getElementById('pmSumber').value.trim(),
    aktif: document.getElementById('pmAktif').checked
  };
  try{
    await db.collection('pengumuman').doc('ujian').set(payload, {merge:true});
    bannerOk(banner, 'Tersimpan. Perubahan langsung tampil di beranda (realtime).');
  }catch(err){
    bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message));
  }
});

/* ---------------- ADMIN: Jadwal & Kalender (upload PDF) ---------------- */
const FILE_UMUM_CONFIG = {
  'jadwal-pelajaran': { infoEl: 'infoJadwalPelajaran', fileEl: 'fileJadwalPelajaran', btnEl: 'btnUploadJadwalPelajaran', bannerEl: 'bannerJadwalPelajaran', label: 'Jadwal Pelajaran' },
  'kalender-pendidikan': { infoEl: 'infoKalenderPendidikan', fileEl: 'fileKalenderPendidikan', btnEl: 'btnUploadKalenderPendidikan', bannerEl: 'bannerKalenderPendidikan', label: 'Kalender Pendidikan' }
};

async function muatInfoFileUmum(){
  for(const key of Object.keys(FILE_UMUM_CONFIG)){
    const cfg = FILE_UMUM_CONFIG[key];
    const infoEl = document.getElementById(cfg.infoEl);
    try{
      const doc = await db.collection('file_umum').doc(key).get();
      if(doc.exists && doc.data().url){
        const d = doc.data();
        const tgl = d.diperbarui && d.diperbarui.toDate ? d.diperbarui.toDate().toLocaleString('id-ID') : '-';
        infoEl.innerHTML = `File saat ini: <a href="${d.url}" target="_blank" style="text-decoration:underline;">${escapeHtml(d.namaFile||'lihat file')}</a> · diupload ${tgl}`;
      } else {
        infoEl.textContent = 'Belum pernah diupload lewat sini — beranda masih pakai file PDF default di repo.';
      }
    }catch(err){
      infoEl.textContent = 'Gagal memuat info: ' + err.message;
    }
  }
}

function pasangUploadHandler(key){
  const cfg = FILE_UMUM_CONFIG[key];
  document.getElementById(cfg.btnEl).addEventListener('click', async () => {
    const fileInput = document.getElementById(cfg.fileEl);
    const banner = document.getElementById(cfg.bannerEl);
    const file = fileInput.files[0];
    if(!file){ bannerErr(banner, 'Pilih file PDF dahulu.'); return; }
    if(file.type !== 'application/pdf'){ bannerErr(banner, 'File harus berformat PDF.'); return; }
    if(file.size > 15 * 1024 * 1024){ bannerErr(banner, 'Ukuran file maksimal 15MB.'); return; }
    const btn = document.getElementById(cfg.btnEl);
    btn.disabled = true; btn.textContent = 'Mengupload…';
    try{
      const ref = storage.ref().child(`file-umum/${key}-${Date.now()}.pdf`);
      await ref.put(file);
      const url = await ref.getDownloadURL();
      await db.collection('file_umum').doc(key).set({
        url, namaFile: file.name, diperbarui: firebase.firestore.FieldValue.serverTimestamp()
      });
      bannerOk(banner, `${cfg.label} berhasil diupload. Tautan di beranda otomatis diperbarui.`);
      fileInput.value = '';
      muatInfoFileUmum();
    }catch(err){
      bannerErr(banner, 'Gagal upload: ' + escapeHtml(err.message));
    }finally{
      btn.disabled = false; btn.textContent = 'Upload / Ganti File';
    }
  });
}
pasangUploadHandler('jadwal-pelajaran');
pasangUploadHandler('kalender-pendidikan');

/* ---------------- ADMIN: Statistik Pengunjung (grafik, hidden dari publik) ---------------- */
const NAMA_HARI_SINGKAT_ID = ['Min','Sen','Sel','Rab','Kam','Jum','Sab'];

async function loadStatistikPengunjung(){
  const ringkasan = document.getElementById('pengunjungRingkasan');
  const chartWrap = document.getElementById('pengunjungChartWrap');
  ringkasan.innerHTML = '<div class="loading">Memuat…</div>';
  chartWrap.innerHTML = '';
  try{
    // Total keseluruhan
    const totalDoc = await db.collection('statistik').doc('pengunjung').get();
    const total = totalDoc.exists ? (totalDoc.data().total || 0) : 0;

    // Ambil s/d 30 hari terakhir dari statistik_harian
    const JUMLAH_HARI = 30;
    const tanggalList = [];
    const now = new Date();
    for(let i = JUMLAH_HARI - 1; i >= 0; i--){
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      tanggalList.push(d.toISOString().slice(0,10));
    }

    const awal = tanggalList[0];
    const snap = await db.collection('statistik_harian')
      .where('tanggal','>=',awal)
      .get();

    const dataHarian = {};
    snap.forEach(doc => {
      const d = doc.data();
      dataHarian[d.tanggal] = d.jumlah || 0;
    });

    const series = tanggalList.map(tgl => ({ tanggal: tgl, jumlah: dataHarian[tgl] || 0 }));
    const totalPeriode = series.reduce((a,b) => a + b.jumlah, 0);
    const hariAktif = series.filter(s => s.jumlah > 0).length;
    const rataRataHarian = hariAktif ? Math.round(totalPeriode / JUMLAH_HARI * 10) / 10 : 0;
    const puncak = series.reduce((max, s) => s.jumlah > max.jumlah ? s : max, {jumlah:0, tanggal:'-'});

    ringkasan.innerHTML = `
      <div class="stat-card"><div class="sc-label">Total Pengunjung (Sepanjang Waktu)</div><div class="sc-value">${total.toLocaleString('id-ID')}</div></div>
      <div class="stat-card"><div class="sc-label">30 Hari Terakhir</div><div class="sc-value">${totalPeriode.toLocaleString('id-ID')}</div></div>
      <div class="stat-card"><div class="sc-label">Rata-rata / Hari</div><div class="sc-value">${rataRataHarian}</div></div>
      <div class="stat-card"><div class="sc-label">Hari Tersibuk</div><div class="sc-value">${puncak.jumlah}</div><div class="hint" style="margin-top:2px;">${puncak.tanggal !== '-' ? formatTanggalPendek(puncak.tanggal) : '-'}</div></div>
    `;

    renderChartPengunjung(series, chartWrap);
  }catch(err){
    ringkasan.innerHTML = `<div class="empty">Gagal memuat statistik. ${escapeHtml(err.message)}</div>`;
  }
}

function formatTanggalPendek(tglStr){
  const [y,m,d] = tglStr.split('-').map(Number);
  return `${d} ${NAMA_BULAN_ID[m-1].substring(0,3)}`;
}

function renderChartPengunjung(series, wrap){
  if(!series.length || series.every(s => s.jumlah === 0)){
    wrap.innerHTML = '<div class="empty">Belum ada data kunjungan tercatat pada periode ini.</div>';
    return;
  }
  const maxVal = Math.max(...series.map(s => s.jumlah), 1);
  let bars = '';
  series.forEach(s => {
    const heightPct = Math.max((s.jumlah / maxVal) * 100, s.jumlah > 0 ? 4 : 0);
    const [y,m,d] = s.tanggal.split('-').map(Number);
    const lbl = `${d}/${m}`;
    bars += `<div class="chart-bar-col" title="${lbl}: ${s.jumlah} pengunjung">
        <div class="chart-bar-val">${s.jumlah > 0 ? s.jumlah : ''}</div>
        <div class="chart-bar" style="height:${heightPct}%;"></div>
        <div class="chart-bar-lbl">${lbl}</div>
      </div>`;
  });
  wrap.innerHTML = `
    <div class="chart-box">
      <p class="hint" style="margin:0 0 14px;">Kunjungan harian, 30 hari terakhir (1 kunjungan dihitung 1x per sesi browser).</p>
      <div class="chart-bars">${bars}</div>
    </div>`;
}

/* ---------------- ADMIN: Pengaturan (Nama & NIP Guru + Kepala Madrasah) ---------------- */
async function muatPengaturan(uid){
  try{
    const guruDoc = await db.collection('pengaturan_guru').doc(uid).get();
    if(guruDoc.exists){
      state.pengaturanGuru = guruDoc.data();
    } else {
      // default awal (kompatibel dengan data yang sudah ada sebelumnya)
      state.pengaturanGuru = { namaGuru: 'Antung Sobri Fattah, S.Ag.', nipGuru: 'NIP. 197402222003121002' };
    }
    document.getElementById('pgNamaGuru').value = state.pengaturanGuru.namaGuru || '';
    document.getElementById('pgNipGuru').value = state.pengaturanGuru.nipGuru || '';

    const sekolahDoc = await db.collection('pengaturan_sekolah').doc('default').get();
    if(sekolahDoc.exists){
      state.pengaturanSekolah = sekolahDoc.data();
    } else {
      state.pengaturanSekolah = { namaKamad: 'Roihanun, S.Pd., M.Pd.', nipKamad: 'NIP. 196812011992032001', kota: 'Balikpapan' };
    }
    document.getElementById('pgNamaKamad').value = state.pengaturanSekolah.namaKamad || '';
    document.getElementById('pgNipKamad').value = state.pengaturanSekolah.nipKamad || '';
    document.getElementById('pgKota').value = state.pengaturanSekolah.kota || '';
  }catch(err){ /* biarkan default kalau gagal muat */ }
}

document.getElementById('btnSimpanPengaturanGuru').addEventListener('click', async () => {
  const banner = document.getElementById('pgGuruBanner');
  const namaGuru = document.getElementById('pgNamaGuru').value.trim();
  const nipGuru = document.getElementById('pgNipGuru').value.trim();
  if(!namaGuru){ bannerErr(banner, 'Nama guru wajib diisi.'); return; }
  try{
    const uid = auth.currentUser.uid;
    await db.collection('pengaturan_guru').doc(uid).set({ namaGuru, nipGuru }, {merge:true});
    state.pengaturanGuru = { namaGuru, nipGuru };
    bannerOk(banner, 'Data guru tersimpan.');
  }catch(err){
    bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message));
  }
});

document.getElementById('btnSimpanPengaturanSekolah').addEventListener('click', async () => {
  const banner = document.getElementById('pgSekolahBanner');
  const namaKamad = document.getElementById('pgNamaKamad').value.trim();
  const nipKamad = document.getElementById('pgNipKamad').value.trim();
  const kota = document.getElementById('pgKota').value.trim();
  if(!namaKamad){ bannerErr(banner, 'Nama Kepala Madrasah wajib diisi.'); return; }
  try{
    await db.collection('pengaturan_sekolah').doc('default').set({ namaKamad, nipKamad, kota }, {merge:true});
    state.pengaturanSekolah = { namaKamad, nipKamad, kota };
    bannerOk(banner, 'Data madrasah tersimpan.');
  }catch(err){
    bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message));
  }
});

/* ---------------- ADMIN: Jurnal Guru ---------------- */
const BULAN_NAMA = {1:'JANUARI',2:'FEBRUARI',3:'MARET',4:'APRIL',5:'MEI',6:'JUNI',7:'JULI',8:'AGUSTUS',9:'SEPTEMBER',10:'OKTOBER',11:'NOVEMBER',12:'DESEMBER'};
const NAMA_HARI_ID = ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
const NAMA_BULAN_ID = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

function tanggalIndonesiaHariIni(kota){
  const now = new Date();
  return `${kota || 'Balikpapan'}, ${now.getDate()} ${NAMA_BULAN_ID[now.getMonth()]} ${now.getFullYear()}`;
}

// isi pilihan Tahun secara dinamis (tidak hardcode) — rentang wajar dari 2 tahun lalu s/d 3 tahun ke depan
(function isiSelectTahunJurnal(){
  const sel = document.getElementById('selectTahunJurnal');
  const tahunSekarang = new Date().getFullYear();
  let opsi = '';
  for(let y = tahunSekarang - 2; y <= tahunSekarang + 3; y++){
    opsi += `<option value="${y}" ${y===tahunSekarang?'selected':''}>${y}</option>`;
  }
  sel.innerHTML = opsi;
})();

document.getElementById('jTanggal').valueAsDate = new Date();
document.getElementById('jTanggal').addEventListener('change', () => {
  if(document.getElementById('jKelasSumber').value) tarikDataAbsensiKeJurnal();
});
document.getElementById('jKelasSumber').addEventListener('change', tarikDataAbsensiKeJurnal);

async function tarikDataAbsensiKeJurnal(){
  const kelasId = document.getElementById('jKelasSumber').value;
  const tanggal = document.getElementById('jTanggal').value;
  const badge = document.getElementById('jOtomatisBadge');
  const hint = document.getElementById('jKelasHint');
  if(!kelasId){ badge.style.display = 'none'; hint.textContent = ''; return; }
  if(!tanggal){ hint.textContent = 'Pilih tanggal dahulu.'; return; }
  hint.textContent = 'Menarik data absensi…';
  try{
    const kelasDoc = await db.collection('kelas_absensi').doc(kelasId).get();
    const kelasNama = kelasDoc.exists ? kelasDoc.data().nama : '';
    const pertemuanDoc = await db.collection('pertemuan').doc(`${kelasId}_${tanggal}`).get();
    if(!pertemuanDoc.exists){
      hint.textContent = `Belum ada data Ambil Absensi untuk kelas ${kelasNama} pada tanggal ini.`;
      badge.style.display = 'none';
      return;
    }
    const pertemuan = pertemuanDoc.data();
    const siswaSnap = await db.collection('siswa').where('kelasId','==',kelasId).orderBy('nama').get();
    const kehadiran = pertemuan.kehadiran || {};
    const tidakHadir = [];
    let s=0, i=0, a=0;
    siswaSnap.forEach(doc => {
      const st = kehadiran[doc.id] || 'H';
      if(st === 'S'){ s++; tidakHadir.push(`${doc.data().nama} (S)`); }
      else if(st === 'I'){ i++; tidakHadir.push(`${doc.data().nama} (I)`); }
      else if(st === 'A'){ a++; tidakHadir.push(`${doc.data().nama} (A)`); }
    });
    document.getElementById('jTempat').value = kelasNama;
    if(pertemuan.materi) document.getElementById('jMateri').value = pertemuan.materi;
    document.getElementById('jSiswaTidakHadir').value = tidakHadir.join(', ');
    document.getElementById('jS').value = s;
    document.getElementById('jI').value = i;
    document.getElementById('jA').value = a;
    badge.style.display = 'inline';
    hint.textContent = `Data ditarik dari Ambil Absensi kelas ${kelasNama} (${tanggal}).`;
  }catch(err){
    hint.textContent = 'Gagal menarik data: ' + err.message;
  }
}

function kosongkanFormJurnal(){
  state.editJurnalId = null;
  document.getElementById('jTanggal').valueAsDate = new Date();
  document.getElementById('jPukul').value = '07:00 - 15:30';
  document.getElementById('jTempat').value = 'MANBPN';
  document.getElementById('jKegiatan').value = '';
  document.getElementById('jMateri').value = '';
  document.getElementById('jIndikator').value = '';
  document.getElementById('jSiswaTidakHadir').value = '';
  document.getElementById('jS').value = 0;
  document.getElementById('jI').value = 0;
  document.getElementById('jA').value = 0;
  document.getElementById('jKeterangan').value = '';
  document.getElementById('jKelasSumber').value = '';
  document.getElementById('jOtomatisBadge').style.display = 'none';
  document.getElementById('jKelasHint').textContent = '';
  document.getElementById('jFormTitle').textContent = 'Tambah Entri Baru';
  document.getElementById('btnSimpanJurnal').textContent = 'Simpan Entri';
  document.getElementById('btnBatalEditJurnal').style.display = 'none';
  document.getElementById('btnHapusJurnal').style.display = 'none';
  document.getElementById('jBanner').innerHTML = '';
}
document.getElementById('btnBatalEditJurnal').addEventListener('click', kosongkanFormJurnal);

document.getElementById('btnHapusJurnal').addEventListener('click', async () => {
  if(!state.editJurnalId) return;
  if(!confirm('Hapus entri jurnal ini? Tindakan ini tidak bisa dibatalkan.')) return;
  try{
    await db.collection('jurnal_guru').doc(state.editJurnalId).delete();
    kosongkanFormJurnal();
    loadJurnalBulan();
  }catch(err){
    alert('Gagal menghapus: ' + err.message);
  }
});

function muatEntriKeForm(id, d){
  state.editJurnalId = id;
  document.getElementById('jTanggal').value = d.tanggal;
  document.getElementById('jPukul').value = d.pukul || '';
  document.getElementById('jTempat').value = d.tempat || '';
  document.getElementById('jKegiatan').value = d.kegiatan || '';
  document.getElementById('jMateri').value = d.materi || '';
  document.getElementById('jIndikator').value = d.indikator || '';
  document.getElementById('jSiswaTidakHadir').value = d.siswaTidakHadir || '';
  document.getElementById('jS').value = d.s ?? 0;
  document.getElementById('jI').value = d.i ?? 0;
  document.getElementById('jA').value = d.a ?? 0;
  document.getElementById('jKeterangan').value = d.keterangan || '';
  document.getElementById('jKelasSumber').value = d.kelasSumberId || '';
  document.getElementById('jOtomatisBadge').style.display = d.kelasSumberId ? 'inline' : 'none';
  document.getElementById('jKelasHint').textContent = '';
  document.getElementById('jFormTitle').textContent = 'Edit Entri (' + d.tanggal + ')';
  document.getElementById('btnSimpanJurnal').textContent = 'Update Entri';
  document.getElementById('btnBatalEditJurnal').style.display = 'inline-block';
  document.getElementById('btnHapusJurnal').style.display = 'inline-block';
  document.getElementById('jBanner').innerHTML = '';
  window.scrollTo({top: document.getElementById('jTanggal').getBoundingClientRect().top + window.scrollY - 100, behavior:'smooth'});
}

document.getElementById('btnSimpanJurnal').addEventListener('click', async () => {
  const banner = document.getElementById('jBanner');
  const tanggal = document.getElementById('jTanggal').value;
  if(!tanggal){ bannerErr(banner, 'Pilih tanggal dahulu.'); return; }
  const payload = {
    tanggal,
    pukul: document.getElementById('jPukul').value.trim(),
    tempat: document.getElementById('jTempat').value.trim(),
    kegiatan: document.getElementById('jKegiatan').value.trim(),
    materi: document.getElementById('jMateri').value.trim(),
    indikator: document.getElementById('jIndikator').value.trim(),
    siswaTidakHadir: document.getElementById('jSiswaTidakHadir').value.trim(),
    s: Number(document.getElementById('jS').value) || 0,
    i: Number(document.getElementById('jI').value) || 0,
    a: Number(document.getElementById('jA').value) || 0,
    keterangan: document.getElementById('jKeterangan').value.trim(),
    kelasSumberId: document.getElementById('jKelasSumber').value || null
  };
  try{
    if(state.editJurnalId){
      await db.collection('jurnal_guru').doc(state.editJurnalId).update(payload);
      bannerOk(banner, 'Entri jurnal berhasil diperbarui.');
    } else {
      await db.collection('jurnal_guru').add(payload);
      bannerOk(banner, 'Entri jurnal baru tersimpan. Form dikosongkan untuk entri berikutnya.');
    }
    kosongkanFormJurnal();
    bannerOk(document.getElementById('jBanner'), 'Tersimpan.');
    loadJurnalBulan();
  }catch(err){
    bannerErr(banner, 'Gagal menyimpan: ' + escapeHtml(err.message));
  }
});

document.getElementById('selectBulanJurnal').addEventListener('change', loadJurnalBulan);
document.getElementById('selectTahunJurnal').addEventListener('change', loadJurnalBulan);

function bulanDefaultSekarang(){
  const m = new Date().getMonth()+1; // 1-12
  return m;
}
document.getElementById('selectBulanJurnal').value = bulanDefaultSekarang();

async function loadJurnalBulan(){
  const box = document.getElementById('jurnalTable');
  const bulanNum = Number(document.getElementById('selectBulanJurnal').value);
  const tahun = Number(document.getElementById('selectTahunJurnal').value);
  box.innerHTML = '<div class="loading">Memuat…</div>';
  try{
    const mm = String(bulanNum).padStart(2,'0');
    const awal = `${tahun}-${mm}-01`;
    const akhir = `${tahun}-${mm}-31`;
    const snap = await db.collection('jurnal_guru')
      .where('tanggal','>=',awal).where('tanggal','<=',akhir)
      .orderBy('tanggal','asc').get();
    if(snap.empty){ box.innerHTML = '<div class="empty">Belum ada entri jurnal bulan ini.</div>'; state.lastJurnal = null; return; }
    const rows = [];
    snap.forEach(doc => rows.push({id:doc.id, ...doc.data()}));

    // urutkan berdasarkan tanggal, lalu jam mulai (dari kolom "Pukul", format "HH:MM - HH:MM")
    function menitMulai(pukul){
      const m = String(pukul||'').match(/(\d{1,2})[.:](\d{2})/);
      if(!m) return 99999; // tanpa jam valid ditaruh di akhir
      return Number(m[1]) * 60 + Number(m[2]);
    }
    rows.sort((a, b) => {
      if(a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? -1 : 1;
      return menitMulai(a.pukul) - menitMulai(b.pukul);
    });

    state.lastJurnal = { bulanNum, tahun, rows };

    let html = '<p class="hint" style="margin-bottom:8px;">Klik salah satu baris untuk mengedit entri itu.</p><div class="table-scroll"><table><thead><tr><th>Tgl</th><th>Pukul</th><th>Kelas/Tempat</th><th>Kegiatan Guru</th><th>No.KD/Materi</th><th>Indikator</th><th>Tdk Hadir</th><th>S</th><th>I</th><th>A</th><th>Keterangan</th></tr></thead><tbody>';
    rows.forEach(r => {
      html += `<tr class="clickable" data-id="${r.id}"><td>${escapeHtml(r.tanggal)}</td><td>${escapeHtml(r.pukul||'')}</td><td>${escapeHtml(r.tempat||'')}</td><td>${escapeHtml(r.kegiatan||'')}</td><td>${escapeHtml(r.materi||'')}</td><td>${escapeHtml(r.indikator||'')}</td><td>${escapeHtml(r.siswaTidakHadir||'')}</td><td>${r.s||0}</td><td>${r.i||0}</td><td>${r.a||0}</td><td>${escapeHtml(r.keterangan||'')}</td></tr>`;
    });
    html += '</tbody></table></div>';
    box.innerHTML = html;
    box.querySelectorAll('tr.clickable').forEach(tr => {
      tr.addEventListener('click', () => {
        const r = rows.find(x => x.id === tr.dataset.id);
        muatEntriKeForm(r.id, r);
      });
    });
  }catch(err){
    box.innerHTML = `<div class="empty">Gagal memuat. ${escapeHtml(err.message)}</div>`;
  }
}

document.getElementById('btnDownloadJurnal').addEventListener('click', () => {
  const j = state.lastJurnal;
  if(!j || !j.rows.length){ alert('Belum ada data jurnal bulan ini untuk didownload.'); return; }
  if(typeof XLSX === 'undefined'){ alert('Gagal memuat modul Excel, coba lagi saat koneksi internet stabil.'); return; }

  const orientasi = document.getElementById('selectOrientasiJurnal').value; // 'landscape' | 'portrait'
  const header = ['HARI/TGL','PUKUL','KELAS/TEMPAT','1.KEGIATAN GURU','2.NO.KD/MATERI PELAJARAN','3.INDIKATOR KOMPETENSI','NAMA SISWA TIDAK HADIR','S','I','A','KETERANGAN/OUTPUT KEGIATAN'];
  const rows = [
    [`AGENDA DAN JURNAL KEGIATAN GURU`],
    [`BULAN : ${BULAN_NAMA[j.bulanNum]} ${j.tahun}`],
    header
  ];
  j.rows.forEach(r => {
    rows.push([r.tanggal, r.pukul||'', r.tempat||'', r.kegiatan||'', r.materi||'', r.indikator||'', r.siswaTidakHadir||'', r.s||0, r.i||0, r.a||0, r.keterangan||'']);
  });

  // baris kosong pemisah sebelum blok tanda tangan
  rows.push([]);
  rows.push([]);
  // "Balikpapan, [tanggal cetak]" — rata kolom terakhir
  rows.push(['', '', '', '', '', '', '', '', '', '', tanggalIndonesiaHariIni(state.pengaturanSekolah.kota)]);
  rows.push([]);
  rows.push(['Mengetahui,', '', '', '', '', '', '', '', '', '', 'Guru Mata Pelajaran,']);
  rows.push(['Kepala Madrasah', '', '', '', '', '', '', '', '', '', '']);
  rows.push([]);
  rows.push([]);
  rows.push([]);
  rows.push([state.pengaturanSekolah.namaKamad || '', '', '', '', '', '', '', '', '', '', state.pengaturanGuru.namaGuru || '']);
  rows.push([state.pengaturanSekolah.nipKamad || '', '', '', '', '', '', '', '', '', '', state.pengaturanGuru.nipGuru || '']);

  const namaFile = `jurnal-guru-${BULAN_NAMA[j.bulanNum]}-${j.tahun}.xlsx`;
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:11},{wch:14},{wch:12},{wch:28},{wch:22},{wch:26},{wch:22},{wch:5},{wch:5},{wch:5},{wch:26}];

  // pengaturan halaman: ukuran A4, orientasi sesuai pilihan, muat pas lebar 1 halaman
  ws['!pageSetup'] = { paperSize: 9, orientation: orientasi, fitToWidth: 1, fitToHeight: 0, scale: 100 };
  ws['!margins'] = { left:0.4, right:0.4, top:0.5, bottom:0.5, header:0.2, footer:0.2 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `${BULAN_NAMA[j.bulanNum]} ${j.tahun}`.substring(0,31));
  XLSX.writeFile(wb, namaFile, {cellStyles:true});
});
function renderModal(inner){
  document.getElementById('modalRoot').innerHTML = `<div class="modal-bg" id="modalBg"><div class="modal-box">${inner}</div></div>`;
  document.getElementById('modalBg').addEventListener('click', (e) => { if(e.target.id === 'modalBg') closeModal(); });
}
function closeModal(){ document.getElementById('modalRoot').innerHTML = ''; }

/* ---------------- ADMIN: Backup / Export ---------------- */
const KOLEKSI_BACKUP = [
  'topik','soal','hasil_ujian',
  'kelas_absensi','siswa','pertemuan','nilai',
  'jurnal_guru','materi_item','pengumuman','file_umum',
  'statistik','statistik_harian',
  'pengaturan_guru','pengaturan_sekolah'
];

function bersihkanNilaiUntukExport(val){
  // ubah Firestore Timestamp jadi string ISO yang aman dibaca/ditulis ulang
  if(val && typeof val === 'object' && typeof val.toDate === 'function'){
    return val.toDate().toISOString();
  }
  if(Array.isArray(val)) return val.map(bersihkanNilaiUntukExport);
  if(val && typeof val === 'object'){
    const out = {};
    Object.keys(val).forEach(k => { out[k] = bersihkanNilaiUntukExport(val[k]); });
    return out;
  }
  return val;
}

// Koleksi inti absensi & nilai — backup dianggap gagal kalau salah satu ini tidak terbaca.
const KOLEKSI_WAJIB_BACKUP = ['kelas_absensi','siswa','pertemuan','nilai'];

async function ambilSemuaDataBackup(onProgress){
  const hasil = {};
  const dilewati = []; // [{nama, alasan}]
  for(const nama of KOLEKSI_BACKUP){
    if(onProgress) onProgress(nama);
    hasil[nama] = [];
    try{
      const snap = await db.collection(nama).get();
      snap.forEach(doc => {
        hasil[nama].push({ id: doc.id, ...bersihkanNilaiUntukExport(doc.data()) });
      });
    }catch(err){
      // Koleksi yang ditolak aturan Firestore (mis. pengaturan_guru milik akun lain)
      // dilewati agar backup koleksi lain tetap jalan.
      if(nama === 'pengaturan_guru' && auth.currentUser){
        try{
          const own = await db.collection(nama).doc(auth.currentUser.uid).get();
          if(own.exists) hasil[nama].push({ id: own.id, ...bersihkanNilaiUntukExport(own.data()) });
          continue;
        }catch(e2){ /* tetap catat sebagai dilewati */ }
      }
      dilewati.push({ nama, alasan: err.message });
    }
  }
  const wajibGagal = dilewati.filter(d => KOLEKSI_WAJIB_BACKUP.includes(d.nama)).map(d => d.nama);
  if(wajibGagal.length){
    throw new Error(`Koleksi penting tidak bisa dibaca: ${wajibGagal.join(', ')}. Cek aturan (Rules) Firestore.`);
  }
  return { data: hasil, dilewati };
}

function pesanBackupSelesai(jenis, dilewati){
  let msg = `Backup ${jenis} berhasil didownload. Data absensi, nilai, kelas &amp; siswa lengkap.`;
  if(dilewati.length){
    msg += `<br><b>Dilewati karena tidak diizinkan aturan Firestore:</b> ${dilewati.map(d => escapeHtml(d.nama)).join(', ')}.`;
  }
  return msg;
}

function unduhBlob(blob, namaFile){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = namaFile;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

document.getElementById('btnBackupJson').addEventListener('click', async () => {
  const banner = document.getElementById('backupBanner');
  const btn = document.getElementById('btnBackupJson');
  btn.disabled = true;
  try{
    const { data, dilewati } = await ambilSemuaDataBackup((nama) => { btn.textContent = `Mengambil ${nama}…`; });
    const paket = { dibuatPada: new Date().toISOString(), koleksiDilewati: dilewati.map(d => d.nama), data };
    const blob = new Blob([JSON.stringify(paket, null, 2)], {type:'application/json'});
    const tgl = tanggalLokalHariIni();
    unduhBlob(blob, `backup-arabic-class-${tgl}.json`);
    bannerOk(banner, pesanBackupSelesai('JSON', dilewati));
  }catch(err){
    bannerErr(banner, 'Gagal membuat backup: ' + escapeHtml(err.message));
  }finally{
    btn.disabled = false; btn.textContent = 'Download Backup (JSON)';
  }
});

document.getElementById('btnBackupExcel').addEventListener('click', async () => {
  const banner = document.getElementById('backupBanner');
  const btn = document.getElementById('btnBackupExcel');
  if(typeof XLSX === 'undefined'){ bannerErr(banner, 'Modul Excel gagal dimuat, coba lagi saat koneksi stabil.'); return; }
  btn.disabled = true;
  try{
    const { data, dilewati } = await ambilSemuaDataBackup((nama) => { btn.textContent = `Mengambil ${nama}…`; });
    const wb = XLSX.utils.book_new();
    KOLEKSI_BACKUP.forEach(nama => {
      const rows = data[nama];
      const ws = rows.length
        ? XLSX.utils.json_to_sheet(rows.map(r => {
            const flat = {};
            Object.keys(r).forEach(k => {
              const v = r[k];
              flat[k] = (v && typeof v === 'object') ? JSON.stringify(v) : v;
            });
            return flat;
          }))
        : XLSX.utils.aoa_to_sheet([['(kosong)']]);
      XLSX.utils.book_append_sheet(wb, ws, nama.substring(0,31));
    });
    const tgl = tanggalLokalHariIni();
    XLSX.writeFile(wb, `backup-arabic-class-${tgl}.xlsx`);
    bannerOk(banner, pesanBackupSelesai('Excel', dilewati));
  }catch(err){
    bannerErr(banner, 'Gagal membuat backup: ' + escapeHtml(err.message));
  }finally{
    btn.disabled = false; btn.textContent = 'Download Backup (Excel)';
  }
});

/* ---------------- ADMIN: Pulihkan dari Backup (hanya data yang hilang) ---------------- */
const KOLEKSI_PULIHKAN = [
  { nama: 'kelas_absensi', label: 'Kelas' },
  { nama: 'siswa',         label: 'Siswa' },
  { nama: 'pertemuan',     label: 'Absensi (pertemuan)' },
  { nama: 'nilai',         label: 'Nilai' },
  { nama: 'jurnal_guru',   label: 'Jurnal Guru' }
];
let rencanaPulihkan = null; // { [koleksi]: [{id, data}] }

(function isiPilihanPulihkan(){
  const wrap = document.getElementById('pilihanPulihkan');
  wrap.innerHTML = KOLEKSI_PULIHKAN.map(k =>
    `<label style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;margin:0;">
      <input type="checkbox" class="cbPulihkan" value="${k.nama}" checked style="width:auto;">${k.label}</label>`).join('');
  const reset = () => {
    rencanaPulihkan = null;
    document.getElementById('pulihkanPratinjau').innerHTML = '';
    document.getElementById('btnJalankanPulihkan').classList.add('hidden');
  };
  wrap.addEventListener('change', reset);
  document.getElementById('filePulihkan').addEventListener('change', reset);
})();

function bacaFileTeks(file){
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('File tidak bisa dibaca.'));
    r.readAsText(file);
  });
}

document.getElementById('btnCekPulihkan').addEventListener('click', async () => {
  const banner = document.getElementById('pulihkanBanner');
  const pratinjau = document.getElementById('pulihkanPratinjau');
  const btnJalan = document.getElementById('btnJalankanPulihkan');
  const btnCek = document.getElementById('btnCekPulihkan');
  banner.innerHTML = ''; pratinjau.innerHTML = ''; btnJalan.classList.add('hidden'); rencanaPulihkan = null;

  const file = document.getElementById('filePulihkan').files[0];
  if(!file){ bannerErr(banner, 'Pilih file backup JSON dahulu.'); return; }
  const dipilih = [...document.querySelectorAll('.cbPulihkan:checked')].map(cb => cb.value);
  if(!dipilih.length){ bannerErr(banner, 'Centang minimal satu bagian yang mau dipulihkan.'); return; }

  let paket;
  try{ paket = JSON.parse(await bacaFileTeks(file)); }
  catch(e){ bannerErr(banner, 'File bukan JSON yang valid. Pastikan memilih file dari tombol "Download Backup (JSON)".'); return; }
  if(!paket || typeof paket.data !== 'object'){
    bannerErr(banner, 'Format file tidak dikenali sebagai backup Arabic Class.'); return;
  }

  btnCek.disabled = true; btnCek.textContent = 'Memeriksa…';
  try{
    const rencana = {};
    let barisHtml = '', total = 0;
    for(const nama of dipilih){
      const label = KOLEKSI_PULIHKAN.find(k => k.nama === nama).label;
      const isiBackup = Array.isArray(paket.data[nama]) ? paket.data[nama] : [];
      const snap = await db.collection(nama).get();
      const idSekarang = new Set();
      snap.forEach(doc => idSekarang.add(doc.id));
      const hilang = isiBackup.filter(d => d && d.id && !idSekarang.has(d.id)).map(d => {
        const { id, ...data } = d;
        return { id, data };
      });
      rencana[nama] = hilang;
      total += hilang.length;
      barisHtml += `<tr><td>${label}</td><td>${isiBackup.length}</td><td>${snap.size}</td><td><b>${hilang.length}</b></td></tr>`;
    }
    const tglBackup = paket.dibuatPada ? new Date(paket.dibuatPada).toLocaleString('id-ID') : 'tidak diketahui';
    pratinjau.innerHTML = `
      <p class="hint" style="margin:6px 0 8px;">File backup dibuat: <b>${escapeHtml(tglBackup)}</b></p>
      <div class="table-scroll" style="margin-bottom:12px;"><table>
        <thead><tr><th>Bagian</th><th>Di file backup</th><th>Di sistem sekarang</th><th>Akan dikembalikan</th></tr></thead>
        <tbody>${barisHtml}</tbody></table></div>`;
    if(total === 0){
      bannerOk(banner, 'Tidak ada data yang hilang — semua isi backup masih ada di sistem. Tidak perlu dipulihkan.');
      return;
    }
    rencanaPulihkan = rencana;
    bannerOk(banner, `${total} data akan dikembalikan. Data yang masih ada di sistem tidak akan diubah. Klik "Pulihkan Sekarang" untuk menjalankan.`);
    btnJalan.classList.remove('hidden');
  }catch(err){
    bannerErr(banner, 'Gagal memeriksa: ' + escapeHtml(err.message));
  }finally{
    btnCek.disabled = false; btnCek.textContent = 'Periksa File';
  }
});

document.getElementById('btnJalankanPulihkan').addEventListener('click', async () => {
  const banner = document.getElementById('pulihkanBanner');
  const btn = document.getElementById('btnJalankanPulihkan');
  if(!rencanaPulihkan) return;
  const total = Object.values(rencanaPulihkan).reduce((a, l) => a + l.length, 0);
  if(!confirm(`Kembalikan ${total} data yang hilang dari file backup? Data yang masih ada tidak akan diubah.`)) return;

  btn.disabled = true; btn.textContent = 'Memulihkan…';
  let berhasil = 0;
  try{
    for(const nama of Object.keys(rencanaPulihkan)){
      const daftar = rencanaPulihkan[nama];
      // Firestore membatasi 500 operasi per batch
      for(let i = 0; i < daftar.length; i += 400){
        const batch = db.batch();
        daftar.slice(i, i + 400).forEach(item => {
          batch.set(db.collection(nama).doc(item.id), item.data);
        });
        await batch.commit();
        berhasil += Math.min(400, daftar.length - i);
        btn.textContent = `Memulihkan… ${berhasil}/${total}`;
      }
    }
    bannerOk(banner, `Selesai. ${berhasil} data berhasil dikembalikan.`);
    rencanaPulihkan = null;
    btn.classList.add('hidden');
    document.getElementById('pulihkanPratinjau').innerHTML = '';
    loadKelasAdmin(); loadKelasSelects();
  }catch(err){
    bannerErr(banner, `Berhenti setelah ${berhasil} dari ${total} data. ${escapeHtml(err.message)} — klik "Periksa File" lagi untuk melanjutkan sisanya.`);
  }finally{
    btn.disabled = false; btn.textContent = 'Pulihkan Sekarang';
  }
});

if(CONFIG_BELUM_DIISI){
  document.getElementById('kelasPublikList').innerHTML =
    '<div class="empty">Konfigurasi Firebase belum diisi. Admin perlu mengisi <code>firebaseConfig</code> di absensi.html (samakan dengan ruang-ujian.html).</div>';
} else {
  loadKelasPublik();
}

/* ---------------- Akses Admin Tersembunyi ---------------- */
(function(){
  const btn = document.getElementById("btnShowAdmin");
  const logo = document.getElementById("brandLogoTap");
  if(!btn) return;

  function tampilkanTombolAdmin(){ btn.classList.add("tampak"); }

  // cara 1: buka lewat URL ...#admin (bisa di-bookmark)
  if(window.location.hash === "#admin") tampilkanTombolAdmin();

  // cara 2: tap/klik logo header 5x berturut-turut dalam 3 detik
  if(logo){
    let jumlahTap = 0, timerReset = null;
    logo.style.cursor = "default";
    logo.addEventListener("click", function(){
      jumlahTap++;
      clearTimeout(timerReset);
      timerReset = setTimeout(function(){ jumlahTap = 0; }, 3000);
      if(jumlahTap >= 5){
        tampilkanTombolAdmin();
        jumlahTap = 0;
      }
    });
  }
})();
