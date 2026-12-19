/**
 * Modul Kamera Langsung (Live Camera Only — Tanpa Upload Galeri)
 * Menggunakan MediaDevices WebRTC getUserMedia (kamera depan/selfie).
 * Menambahkan watermark permanen (Nama, Divisi, Waktu Real-Time, Koordinat GPS).
 */

export class LiveCameraController {
  constructor() {
    this.stream = null;
    this.videoEl = null;
    this.facingMode = 'user';
  }

  async start(videoEl, facingMode = 'user') {
    this.stop();
    this.videoEl = videoEl;
    this.facingMode = facingMode;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        'Kamera tidak dapat diakses di browser ini. Pastikan dibuka lewat HTTPS atau localhost dan izinkan akses kamera.'
      );
    }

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

    videoEl.srcObject = this.stream;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.muted = true;
    await videoEl.play();
    return true;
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
   */
  captureWithWatermark({ employeeName, division, typeLabel, location, distanceText }) {
    if (!this.videoEl || !this.isRunning()) {
      throw new Error('Kamera belum aktif. Nyalakan kamera terlebih dahulu.');
    }

    const vw = this.videoEl.videoWidth || 640;
    const vh = this.videoEl.videoHeight || 480;
    const targetW = 640;
    const targetH = Math.round((vh / vw) * targetW) || 480;

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');

    // Mirror correction untuk kamera depan
    if (this.facingMode === 'user') {
      ctx.save();
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(this.videoEl, 0, 0, targetW, targetH);
      ctx.restore();
    } else {
      ctx.drawImage(this.videoEl, 0, 0, targetW, targetH);
    }

    // Watermark bar bawah (termasuk alamat asli & koordinat)
    const hasAddr = Boolean(location?.address);
    const barH = hasAddr ? 98 : 82;
    const grad = ctx.createLinearGradient(0, targetH - barH - 16, 0, targetH);
    grad.addColorStop(0, 'rgba(6, 36, 58, 0)');
    grad.addColorStop(0.28, 'rgba(6, 36, 58, 0.8)');
    grad.addColorStop(1, 'rgba(6, 36, 58, 0.95)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, targetH - barH - 16, targetW, barH + 16);

    const now = new Date();
    const timeStr = now.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    const baseOffset = hasAddr ? 16 : 0;
    ctx.fillStyle = '#34d399';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`LGS GRAFIS • ${typeLabel.toUpperCase()} (LIVE CAMERA)`, 14, targetH - 56 - baseOffset);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`${employeeName} — ${division}`, 14, targetH - 36 - baseOffset);

    ctx.fillStyle = '#e0f2fe';
    ctx.font = '12px monospace';
    const locStr = location
      ? `${location.lat}, ${location.lng} (±${location.accuracy}m • ${distanceText || ''})`
      : 'Lokasi belum terkunci';
    ctx.fillText(`${timeStr} | ${locStr}`, 14, targetH - 15 - baseOffset);

    if (hasAddr) {
      ctx.fillStyle = '#bae6fd';
      ctx.font = '11.5px sans-serif';
      const shortAddr =
        location.address.length > 74 ? location.address.slice(0, 71) + '...' : location.address;
      ctx.fillText(`📍 ${shortAddr}`, 14, targetH - 12);
    }

    return canvas.toDataURL('image/jpeg', 0.72);
  }
}
