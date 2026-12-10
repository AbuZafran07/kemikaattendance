import { useRef, useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Camera, X, MapPin, AlertCircle, CheckCircle2, Info, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import logger from "@/lib/logger";

interface OfficeLocation {
  name: string;
  latitude: number;
  longitude: number;
  radius: number;
}

interface CameraCaptureProps {
  onCapture: (photoUrl: string, isInsideArea: boolean) => void;
  onClose: () => void;
  isOpen: boolean;
  title?: string;
  /** Lewati pengambilan & validasi lokasi kantor (dipakai di luar konteks absensi, misalnya modul kendaraan). */
  skipOfficeCheck?: boolean;
  /** Kamera yang dibuka lebih dulu: "user" (depan, untuk absensi) atau "environment" (belakang, untuk memotret objek). */
  facingMode?: "user" | "environment";
  /** Tampilkan tombol balik kamera depan ⇄ belakang. */
  allowSwitch?: boolean;
  /** Teks petunjuk di atas layar kamera; default-nya petunjuk foto wajah absensi. */
  instruction?: string;
}

export const CameraCapture = ({ onCapture, onClose, isOpen, title = "Ambil Foto Absensi", skipOfficeCheck = false, facingMode = "user", allowSwitch = false, instruction }: CameraCaptureProps) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [isCapturing, setIsCapturing] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">(facingMode);
  const [location, setLocation] = useState<{ lat: number | null; lng: number | null }>({
    lat: null,
    lng: null,
  });
  const [address, setAddress] = useState<string | null>(null);
  const [locationStatus, setLocationStatus] = useState<{
    inside: boolean;
    officeName?: string;
  }>({ inside: false });
  const [showInstruction, setShowInstruction] = useState(true);
  const [officeLocations, setOfficeLocations] = useState<OfficeLocation[]>([]);

  // 📏 Hitung jarak antar dua titik (meter)
  const getDistanceInMeters = useCallback((lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371e3;
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }, []);

  // 🏢 Fetch lokasi kantor dari database dengan cache localStorage
  useEffect(() => {
    const CACHE_KEY = 'office_locations_cache';
    const CACHE_DURATION = 5 * 60 * 1000; // 5 menit

    const fetchOfficeLocations = async () => {
      try {
        // Cek cache terlebih dahulu
        const cached = localStorage.getItem(CACHE_KEY);
        if (cached) {
          const { data, timestamp } = JSON.parse(cached);
          if (Date.now() - timestamp < CACHE_DURATION) {
            setOfficeLocations(data as OfficeLocation[]);
            logger.info('Office locations loaded from cache');
            return;
          }
        }

        // Fetch dari database jika cache expired atau tidak ada
        const { data, error } = await supabase.rpc('get_office_locations');
        if (error) {
          logger.error('Error fetching office locations:', error);
          // Gunakan cache lama jika ada error
          if (cached) {
            const { data: cachedData } = JSON.parse(cached);
            setOfficeLocations(cachedData as OfficeLocation[]);
          }
          return;
        }
        if (data && Array.isArray(data)) {
          setOfficeLocations(data as unknown as OfficeLocation[]);
          // Simpan ke cache
          localStorage.setItem(CACHE_KEY, JSON.stringify({
            data,
            timestamp: Date.now()
          }));
          logger.info('Office locations cached');
        }
      } catch (err) {
        logger.error('Failed to fetch office locations:', err);
      }
    };
    if (!skipOfficeCheck) fetchOfficeLocations();
  }, [skipOfficeCheck]);

  // 🕒 Update waktu real-time setiap detik
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // 🚀 Saat kamera dibuka
  useEffect(() => {
    if (isOpen) {
      setFacing(facingMode);
      startCamera(facingMode);
      setShowInstruction(true);
    } else {
      stopCamera();
    }
    return stopCamera;
  }, [isOpen, facingMode]);

  // Dialog video can mount after the camera promise resolves.
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream, isOpen]);

  // 📍 Validasi lokasi terhadap office locations
  const validateLocation = useCallback((latitude: number, longitude: number) => {
    let inside = false;
    let nearestOfficeName = "";
    let nearestDistance = Infinity;
    
    for (const office of officeLocations) {
      const distance = getDistanceInMeters(latitude, longitude, office.latitude, office.longitude);
      if (distance <= office.radius) {
        inside = true;
        nearestOfficeName = office.name;
        break;
      }
      // Track nearest office for display even if outside
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestOfficeName = office.name;
      }
    }
    setLocationStatus({ inside, officeName: nearestOfficeName });
  }, [officeLocations, getDistanceInMeters]);

  // Fetch lokasi saat kamera dibuka dan office locations sudah tersedia
  useEffect(() => {
    if (isOpen && (skipOfficeCheck || officeLocations.length > 0)) {
      getCurrentLocation();
    }
  }, [isOpen, officeLocations, skipOfficeCheck]);

  // Re-validate lokasi saat office locations berubah
  useEffect(() => {
    if (location.lat && location.lng && officeLocations.length > 0) {
      validateLocation(location.lat, location.lng);
    }
  }, [officeLocations, location.lat, location.lng, validateLocation]);

  // 📍 Ambil lokasi user
  const getCurrentLocation = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setLocation({ lat: latitude, lng: longitude });
        validateLocation(latitude, longitude);
        await getAddressFromCoords(latitude, longitude);
      },
      (err) => logger.error("Gagal ambil lokasi:", err),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };

  // 🌍 Ambil nama alamat dari koordinat (reverse geocoding via backend)
  const getAddressFromCoords = async (lat: number, lng: number) => {
    try {
      setAddress("Memuat alamat...");
      
      // Use server-side geocoding to avoid exposing coordinates to third party
      const { data, error } = await supabase.functions.invoke('reverse-geocode', {
        body: { lat, lng }
      });
      
      if (error) {
        logger.error('Geocoding error:', error);
        // Fallback: tampilkan koordinat sebagai alamat
        setAddress(`Koordinat: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        return;
      }
      
      if (data?.address) {
        setAddress(data.address);
      } else if (data?.error) {
        logger.error('Geocoding service error:', data.error);
        // Fallback: tampilkan koordinat sebagai alamat
        setAddress(`Koordinat: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      } else {
        setAddress("Alamat tidak ditemukan");
      }
    } catch (err) {
      logger.error('Geocoding fetch error:', err);
      // Fallback: tampilkan koordinat sebagai alamat
      setAddress(`Koordinat: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    }
  };

  const stopCamera = () => {
    requestRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setStream(null);
    setVideoReady(false);
  };

  const startCamera = async (mode: "user" | "environment" = facing) => {
    stopCamera();
    const request = requestRef.current;
    setStarting(true);
    setCameraError(null);
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode === "environment" ? { ideal: "environment" } : "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (request !== requestRef.current) {
        mediaStream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = mediaStream;
      setStream(mediaStream);
      if (videoRef.current) videoRef.current.srcObject = mediaStream;
    } catch {
      if (request === requestRef.current) {
        setCameraError("Tidak dapat mengakses kamera. Izinkan kamera di pengaturan browser, lalu coba lagi.");
      }
    } finally {
      if (request === requestRef.current) setStarting(false);
    }
  };

  const switchCamera = () => {
    const next = facing === "user" ? "environment" : "user";
    setFacing(next);
    startCamera(next);
  };

  // 🔊 Bunyi kamera (notifikasi)
  const playCameraSound = () => {
    const audio = new Audio("https://actions.google.com/sounds/v1/foley/camera_shutter_click.ogg");
    audio.play().catch(() => undefined);
  };

  // 📸 Ambil foto + overlay lokasi + bunyi
  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current || !videoRef.current.videoWidth) return;

    setShowInstruction(false); // sembunyikan pesan saat ambil foto
    playCameraSound(); // bunyi notifikasi
    setIsCapturing(true);

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) { setIsCapturing(false); return; }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);

    const timestamp = currentTime.toLocaleString("id-ID", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    // Prioritaskan alamat daripada koordinat
    const addrText = address && !address.includes("Koordinat") && !address.includes("Lokasi:") 
      ? address 
      : (location.lat && location.lng 
          ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}` 
          : "Lokasi tidak tersedia");

    const areaStatus = locationStatus.inside ? `✅ Dalam area ${locationStatus.officeName}` : "❌ Di luar area kantor";

    // 🧾 Overlay informasi di foto
    ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
    ctx.fillRect(10, canvas.height - 100, 520, 90);

    ctx.fillStyle = "#fff";
    ctx.font = "bold 18px Arial";
    ctx.fillText(timestamp, 20, canvas.height - 72);
    ctx.font = "14px Arial";
    // Tampilkan alamat dengan max length untuk mencegah overflow
    const displayAddr = addrText.length > 60 ? addrText.substring(0, 57) + "..." : addrText;
    ctx.fillText(displayAddr, 20, canvas.height - 48);
    if (!skipOfficeCheck) {
      ctx.fillStyle = locationStatus.inside ? "#00ff7f" : "#ff4d4f";
      ctx.fillText(areaStatus, 20, canvas.height - 24);
    }

    // Simpan hasil foto ke blob
    canvas.toBlob(
      (blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          onCapture(url, skipOfficeCheck ? true : locationStatus.inside);
          stopCamera();
          onClose();
        }
        setIsCapturing(false);
      },
      "image/jpeg",
      0.9,
    );
  };

  const formatTime = () =>
    currentTime.toLocaleString("id-ID", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-3xl p-0 gap-0 max-h-[90dvh] overflow-y-auto">
        <DialogHeader className="p-4 pr-10 pb-3">
          <DialogTitle className="break-words">{title}</DialogTitle>
        </DialogHeader>

        <div className="relative bg-muted">
          <video ref={videoRef} autoPlay muted playsInline onLoadedData={() => setVideoReady(true)} className="w-full min-h-48 max-h-[55dvh] object-contain" />
          <canvas ref={canvasRef} className="hidden" />

          {/* 💬 Pesan instruksi */}
          {showInstruction && (
            <div className="absolute top-4 left-1/2 transform -translate-x-1/2 w-[calc(100%-2rem)] max-w-lg bg-background/90 text-foreground text-sm px-4 py-2 rounded-md shadow-md flex items-center gap-2">
              <Info className="h-4 w-4 text-primary shrink-0" />
              <span>{instruction ?? "Harap absen dengan wajah terlihat jelas dan pencahayaan cukup"}</span>
            </div>
          )}

          {allowSwitch && (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              className="absolute bottom-4 right-4 rounded-full"
              onClick={switchCamera}
              disabled={starting || isCapturing}
              title={facing === "environment" ? "Ganti ke kamera depan" : "Ganti ke kamera belakang"}
              aria-label={facing === "environment" ? "Ganti ke kamera depan" : "Ganti ke kamera belakang"}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          )}

          {/* 📍 Info lokasi di layar */}
          <div className="absolute bottom-4 left-4 bg-background/90 text-foreground px-3 py-2 rounded text-xs font-semibold space-y-1">
            <div>{formatTime()}</div>
            <div className="flex items-center gap-1">
              <MapPin className="h-3 w-3 text-destructive" />
              {address && !address.includes("Memuat") ? (
                <span className="max-w-[250px] truncate">{address}</span>
              ) : location.lat && location.lng ? (
                <span>{`${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`}</span>
              ) : (
                <span className="text-destructive">GPS belum siap</span>
              )}
            </div>
            {address && address.includes("Koordinat") && location.lat && location.lng && (
              <div className="text-[10px] text-muted-foreground">{`${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`}</div>
            )}
            {officeLocations.length > 0 && location.lat && location.lng && (
              <div className={`flex items-center gap-1 ${locationStatus.inside ? "text-primary" : "text-destructive"}`}>
                {locationStatus.inside ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
                <span>{locationStatus.inside ? `Dalam area ${locationStatus.officeName}` : "Di luar area kantor"}</span>
              </div>
            )}
          </div>
        </div>

        {cameraError && (
          <div className="px-4 py-2 space-y-2">
            <p role="alert" className="text-sm text-destructive">{cameraError}</p>
            <Button variant="outline" size="sm" onClick={() => startCamera(facing)}>Coba lagi</Button>
          </div>
        )}
        {/* Tombol Aksi */}
        <div className="p-4 flex gap-2 justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              stopCamera();
              onClose();
            }}
          >
            <X className="h-4 w-4 mr-2" /> Batal
          </Button>
          <Button type="button" onClick={capturePhoto} disabled={isCapturing || !stream || !videoReady || starting}>
            <Camera className="h-4 w-4 mr-2" /> Ambil Foto
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
