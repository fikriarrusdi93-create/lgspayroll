/**
 * Modul Kamera Langsung (Live Camera Only — Tanpa Upload Galeri & Tanpa Opsi Ganti Kamera)
 * - Absen Masuk & Absen Pulang Percetakan: Kamera Depan ('user') untuk selfie wajah.
 * - Absen Pulang Karyawan Live: WAJIB Kamera Belakang ('environment') tanpa mirror
 *   dan resolusi tajam untuk memotret layar Dashboard Hasil Live (Shopee/TikTok).
 * - Menambahkan watermark permanen (Nama, Divisi, Waktu Real-Time, Koordinat GPS & Alamat).
 */

function isMobileClient() {
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && window.innerWidth <= 1024);
}

export class LiveCameraController {
  constructor() {
    this.stream = null;
    this.videoEl = null;
    this.facingMode = 'user';
    this.actualFacingMode = 'user';
  }

  async _openRearCameraStream(strictRearOnMobile = true) {
    const mobile = isMobileClient();

    // 1. Paksa exact: 'environment' agar HP langsung membuka kamera belakang
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { exact: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 960 }
        }
      });
      return stream;
    } catch {
      // Lanjut cek enumerasi perangkat / ideal constraint
    }

    // 2. Coba cari deviceId kamera belakang secara eksplisit (berguna untuk beberapa browser Android/iOS)
    try {
      if (navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        const rearDevice = videoInputs.find((d) =>
          /back|rear|environment|belakang/i.test(d.label || '')
        );
        if (rearDevice?.deviceId) {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              deviceId: { exact: rearDevice.deviceId },
              width: { ideal: 1280 },
              height: { ideal: 960 }
            }
          });
          return stream;
        }
      }
    } catch {
      // Lanjut fallback terkontrol
    }

    // 3. Coba facingMode ideal: 'environment'
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 960 }
        }
      });
      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings ? track.getSettings() : {};
      const reportedFacing = String(settings.facingMode || '').toLowerCase();

      // Di HP: tolak jika browser malah fallback ke kamera depan ('user')!
      if (mobile && strictRearOnMobile && reportedFacing === 'user') {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error(
          'Absen Pulang Karyawan Live WAJIB menggunakan Kamera Belakang untuk memotret Dashboard Hasil Live. Kamera depan tidak diperbolehkan.'
        );
      }
      return stream;
    } catch (err) {
      if (mobile && strictRearOnMobile) {
        throw new Error(
          err?.message && err.message.includes('Kamera Belakang')
            ? err.message
            : 'Gagal membuka Kamera Belakang di HP Anda. Pastikan izin kamera aktif dan kamera belakang tidak sedang dipakai aplikasi lain.'
        );
      }
    }

    // 4. Khusus Laptop/PC (non-mobile) tanpa kamera belakang: izinkan webcam untuk testing
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 } }
    });
  }

  async start(videoEl, facingMode = 'user', { strictRearOnMobile = true } = {}) {
    this.stop();
    this.videoEl = videoEl;
    this.facingMode = facingMode;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        'Kamera tidak dapat diakses di browser ini. Pastikan dibuka lewat HTTPS atau localhost dan izinkan akses kamera.'
      );
    }

    if (facingMode === 'environment') {
      this.stream = await this._openRearCameraStream(strictRearOnMobile);
    } else {
      const constraints = {
        audio: false,
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 720 },
          height: { ideal: 540 }
        }
      };

      try {
        this.stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch {
        // Fallback tanpa constraint facingMode (misal webcam desktop)
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
    }

    const track = this.stream.getVideoTracks()[0];
    const trackSettings = track?.getSettings ? track.getSettings() : {};
    this.actualFacingMode = trackSettings.facingMode || facingMode;

    // Pastikan preview video tidak terbalik untuk kamera belakang
    if (facingMode === 'environment') {
      videoEl.classList.remove('mirrored');
    } else {
      videoEl.classList.add('mirrored');
    }

    videoEl.srcObject = this.stream;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.muted = true;
    await videoEl.play();
    return {
      ok: true,
      facingMode: this.actualFacingMode,
      isRear: facingMode === 'environment'
    };
  }

  stop() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  isRunning() {
    return Boolean(this.stream && this.stream.active);
  }

  /**
   * Tangkap foto langsung dari stream kamera + bakar watermark waktu & lokasi
   * - highRes = true digunakan untuk memotret Dashboard Hasil Live (kamera belakang, 1280px, kualitas tinggi)
   */
  captureWithWatermark({
    employeeName,
    division,
    typeLabel,
    location,
    distanceText,
    highRes = false
  }) {
    if (!this.videoEl || !this.isRunning()) {
      throw new Error('Kamera belum aktif. Nyalakan kamera terlebih dahulu.');
    }

    const vw = this.videoEl.videoWidth || (highRes ? 1280 : 640);
    const vh = this.videoEl.videoHeight || (highRes ? 960 : 480);
    const isRearMode = this.facingMode === 'environment';
    const targetW = highRes || isRearMode ? Math.min(1280, Math.max(960, vw)) : 640;
    const targetH = Math.round((vh / vw) * targetW) || (isRearMode ? 720 : 480);

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');

    // Mirror correction HANYA untuk kamera depan ('user'); kamera belakang JANGAN di-mirror agar teks Dashboard terbaca!
    if (this.facingMode === 'user') {
      ctx.save();
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(this.videoEl, 0, 0, targetW, targetH);
      ctx.restore();
    } else {
      ctx.drawImage(this.videoEl, 0, 0, targetW, targetH);
    }

    // Skala font watermark proporsional terhadap lebar gambar
    const scale = targetW / 640;
    const padX = Math.round(14 * scale);
    const hasAddr = Boolean(location?.address);
    const barH = Math.round((hasAddr ? 98 : 82) * scale);
    const gradTop = Math.round(16 * scale);
    const grad = ctx.createLinearGradient(0, targetH - barH - gradTop, 0, targetH);
    grad.addColorStop(0, 'rgba(6, 36, 58, 0)');
    grad.addColorStop(0.28, 'rgba(6, 36, 58, 0.82)');
    grad.addColorStop(1, 'rgba(6, 36, 58, 0.96)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, targetH - barH - gradTop, targetW, barH + gradTop);

    const now = new Date();
    const timeStr = now.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    const baseOffset = hasAddr ? Math.round(16 * scale) : 0;
    const camTag = isRearMode ? 'KAMERA BELAKANG' : 'LIVE CAMERA';
    ctx.fillStyle = '#34d399';
    ctx.font = `bold ${Math.round(13 * scale)}px sans-serif`;
    ctx.fillText(
      `LGS GRAFIS • ${typeLabel.toUpperCase()} (${camTag})`,
      padX,
      targetH - Math.round(56 * scale) - baseOffset
    );

    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(15 * scale)}px sans-serif`;
    ctx.fillText(
      `${employeeName} — ${division}`,
      padX,
      targetH - Math.round(36 * scale) - baseOffset
    );

    ctx.fillStyle = '#e0f2fe';
    ctx.font = `${Math.round(12 * scale)}px monospace`;
    const locStr = location
      ? `${location.lat}, ${location.lng} (±${location.accuracy}m • ${distanceText || ''})`
      : 'Lokasi belum terkunci';
    ctx.fillText(`${timeStr} | ${locStr}`, padX, targetH - Math.round(15 * scale) - baseOffset);

    if (hasAddr) {
      ctx.fillStyle = '#bae6fd';
      ctx.font = `${Math.round(11.5 * scale)}px sans-serif`;
      const shortAddr =
        location.address.length > 78 ? location.address.slice(0, 75) + '...' : location.address;
      ctx.fillText(`📍 ${shortAddr}`, padX, targetH - Math.round(12 * scale));
    }

    return canvas.toDataURL('image/jpeg', isRearMode || highRes ? 0.85 : 0.72);
  }
}
