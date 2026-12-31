import { useState, useEffect, useRef } from "react";
import { useLeaveEligibilityBase } from "@/hooks/useLeaveEligibility";
import { useTranslation } from "react-i18next";
import { annualLeaveActiveFrom } from "@/lib/leaveEligibility";
import logger from "@/lib/logger";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import {
  Camera,
  MapPin,
  LogOut,
  User,
  Calendar,
  FileText,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  AlertTriangle,
  Car,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import logo from "@/assets/logo.png";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { CameraCapture } from "@/components/CameraCapture";
import { EmployeeBottomNav } from "@/components/EmployeeBottomNav";
import { useNavigate } from "react-router-dom";
import { uploadAttendancePhoto } from "@/lib/attendancePhotoUpload";
import LateReasonDialog from "@/components/LateReasonDialog";
import CompanyCalendar from "@/components/dashboard/CompanyCalendar";
import AccountLockedCard from "@/components/AccountLockedCard";
import { format } from "date-fns";
import MarqueeBanner from "@/components/MarqueeBanner";
import PWAInstallPrompt from "@/components/PWAInstallPrompt";
import MyDelegatedTasks from "@/components/MyDelegatedTasks";
import TodayVehicleCard from "@/components/TodayVehicleCard";
import { isHybridWorkType } from "@/lib/workType";

// Office coordinates and work hours will be fetched from system settings

// Translates server-side rejections into Indonesian toasts. Never surfaces internal
// flag/rule details to employees — only this one generic, friendly message.
const describeAttendanceError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (message.includes("LOKASI_DI_LUAR_AREA_KANTOR")) {
    return "Lokasi absensi di luar area kantor. Pastikan GPS aktif dan Anda berada di lokasi kantor.";
  }
  if (message.includes("ALASAN_WAJIB_TERLAMBAT") || message.includes("ALASAN_WAJIB_PULANG_CEPAT")) {
    return "Alasan wajib diisi minimal 20 karakter.";
  }
  if (message.includes("KENDARAAN_BELUM_DIKEMBALIKAN")) {
    return "Absen diblokir. Selesaikan pengembalian kendaraan terlebih dahulu, lalu coba lagi.";
  }
  return message;
};

const MIN_LATE_REASON_LENGTH = 20;

interface AttendanceStatusPreview {
  status: "hadir" | "terlambat" | "pulang_cepat";
  late_minutes: number;
  requires_reason: boolean;
  min_reason_length: number;
  server_now: string;
}

interface WorkHoursConfig {
  check_in_start: string;
  check_in_end: string;
  check_out_start: string;
  check_out_end: string;
  late_tolerance_minutes: number;
  early_leave_tolerance_minutes: number;
}
interface StatsData {
  leaveBalance: number;
  leaveTotal: number;
  attendanceCount: number;
}
const EmployeeView = () => {
  const [isCheckedIn, setIsCheckedIn] = useState(false);
  const [checkInTime, setCheckInTime] = useState<string | null>(null);
  const [todayAttendance, setTodayAttendance] = useState<any>(null);
  const [recentAttendance, setRecentAttendance] = useState<any[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [cameraMode, setCameraMode] = useState<"checkin" | "checkout">("checkin");
  const [officeLocations, setOfficeLocations] = useState<
    Array<{
      name: string;
      latitude: number;
      longitude: number;
      radius: number;
    }>
  >([]);
  const [workHours, setWorkHours] = useState<WorkHoursConfig | null>(null);
  const [stats, setStats] = useState<StatsData>({
    leaveBalance: 0,
    leaveTotal: 12,
    attendanceCount: 0,
  });
  const [currentTime, setCurrentTime] = useState(new Date());
  const [gpsStatus, setGpsStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [currentLocation, setCurrentLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [nearestOffice, setNearestOffice] = useState<{
    name: string;
    distance: number;
  } | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [calendarTab, setCalendarTab] = useState<"kalender" | "mobil">("kalender");
  const [vehicleBlockStatus, setVehicleBlockStatus] = useState<{
    blocked: boolean;
    warn: boolean;
    booking_id: string | null;
  } | null>(null);
  const [lateReasonDialog, setLateReasonDialog] = useState<{
    open: boolean;
    type: "terlambat" | "pulang_cepat";
    durationText: string;
  }>({ open: false, type: "terlambat", durationText: "" });
  const lateReasonResolverRef = useRef<((reason: string | null) => void) | null>(null);
  const { signOut, profile, user } = useAuth();
  const { t } = useTranslation();
  // Cuti tahunan baru timbul setelah leave.first_entitlement_months bulan (PP Pasal 11).
  const leaveBase = useLeaveEligibilityBase(profile);
  const annualActive = annualLeaveActiveFrom(profile?.join_date ?? null, leaveBase?.firstEntitlementMonths ?? null);
  const annualNotYetDate = leaveBase && annualActive && leaveBase.today < annualActive ? annualActive : null;
  const { toast } = useToast();
  const navigate = useNavigate();
  useEffect(() => {
    checkAdminStatus();
    fetchOfficeLocation();
    fetchWorkHours();
    fetchTodayAttendance();
    fetchRecentAttendance();
    fetchStats();
    
  }, [profile?.id, user?.id]);


  // Check if user is admin - admins don't need attendance
  const checkAdminStatus = async () => {
    if (!user?.id) return;
    
    const { data: roleData } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .single();
    
    setIsAdmin(roleData?.role === 'admin');
  };

  // Real-time clock update
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Cek blokir absen karena mobil belum dikembalikan (hanya tampilan — pemblokiran sesungguhnya
  // ditegakkan di database lewat trigger enforce_employee_attendance_clock).
  useEffect(() => {
    if (!profile?.id) return;
    const checkVehicleBlock = async () => {
      const todayWib = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
      const { data, error } = await supabase.rpc("vehicle_attendance_block_status" as any, {
        p_user: profile.id,
        p_date: todayWib,
      });
      if (error) {
        logger.error("Gagal memeriksa status blokir kendaraan", error);
        return;
      }
      const result = data as { blocked: boolean; warn: boolean; booking_id: string | null } | null;
      setVehicleBlockStatus(result && (result.blocked || result.warn) ? result : null);
    };
    checkVehicleBlock();
  }, [profile?.id]);

  // Fetch GPS location on mount
  useEffect(() => {
    const fetchGpsLocation = async () => {
      if (officeLocations.length === 0) return;
      setGpsStatus("loading");
      try {
        const location = await getCurrentLocation();
        setCurrentLocation(location);

        // Find nearest office
        let nearest: {
          name: string;
          distance: number;
        } | null = null;
        for (const office of officeLocations) {
          const distance = calculateDistance(location.latitude, location.longitude, office.latitude, office.longitude);
          if (!nearest || distance < nearest.distance) {
            nearest = {
              name: office.name,
              distance,
            };
          }
        }
        setNearestOffice(nearest);
        setGpsStatus("success");
      } catch (error) {
        logger.error("GPS error:", error);
        setGpsStatus("error");
      }
    };
    if (officeLocations.length > 0) {
      fetchGpsLocation();
    }
  }, [officeLocations]);
  const fetchOfficeLocation = async () => {
    try {
      const { data, error } = await supabase.rpc("get_office_locations");
      if (error) throw error;
      if (data && Array.isArray(data)) {
        const locations = data as Array<{
          name: string;
          latitude: number;
          longitude: number;
          radius: number;
        }>;
        setOfficeLocations(locations);
      }
    } catch (error) {
      logger.error("Error fetching office locations:", error);
    }
  };
  const fetchWorkHours = async () => {
    try {
      // Try effective work hours first (considers special periods like Ramadhan)
      const { data: effectiveData, error: effectiveError } = await supabase.rpc('get_effective_work_hours');
      if (!effectiveError && effectiveData) {
        setWorkHours(effectiveData as unknown as WorkHoursConfig);
        return;
      }
      // Fallback to normal work hours
      const { data, error } = await supabase.rpc('get_work_hours');
      if (error) throw error;
      if (data) {
        setWorkHours(data as unknown as WorkHoursConfig);
      }
    } catch (error) {
      logger.error("Error fetching work hours:", error);
    }
  };
  const fetchTodayAttendance = async () => {
    if (!profile?.id) return;
    
    const today = new Date().toISOString().split("T")[0];
    const { data, error } = await supabase
      .from("attendance")
      .select("*")
      .eq("user_id", profile.id)
      .gte("check_in_time", `${today}T00:00:00`)
      .lte("check_in_time", `${today}T23:59:59`)
      .order("check_in_time", { ascending: false })
      .limit(1)
      .maybeSingle();
    
    if (error) {
      logger.error("Error fetching today attendance:", error);
      return;
    }
    
    if (data) {
      setTodayAttendance(data);
      setIsCheckedIn(true);
      setCheckInTime(
        new Date(data.check_in_time).toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
    } else {
      // No attendance today - reset state
      setTodayAttendance(null);
      setIsCheckedIn(false);
      setCheckInTime(null);
    }
  };
  const fetchRecentAttendance = async () => {
    if (!profile?.id) return;
    
    const { data, error } = await supabase
      .from("attendance")
      .select("*")
      .eq("user_id", profile.id)
      .order("check_in_time", {
        ascending: false,
      })
      .limit(3);
    
    if (error) {
      logger.error("Error fetching recent attendance:", error);
      return;
    }
    
    if (data) {
      setRecentAttendance(data);
    }
  };
  const fetchStats = async () => {
    if (!profile?.id) return;
    try {
      // Get current month attendance count
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();
      const { count: attendanceCount } = await supabase
        .from("attendance")
        .select("*", {
          count: "exact",
          head: true,
        })
        .eq("user_id", profile.id)
        .gte("check_in_time", startOfMonth)
        .lte("check_in_time", endOfMonth);
      setStats({
        leaveBalance: profile.remaining_leave || 0,
        leaveTotal: profile.annual_leave_quota || 12,
        attendanceCount: attendanceCount || 0,
      });
    } catch (error) {
      logger.error("Error fetching stats:", error);
    }
  };
  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c; // Distance in meters
  };
  const getCurrentLocation = (): Promise<{
    latitude: number;
    longitude: number;
    accuracy: number | null;
    timestamp: string | null;
  }> => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("Geolocation tidak didukung oleh browser Anda"));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => {
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: typeof position.coords.accuracy === "number" ? position.coords.accuracy : null,
            timestamp: position.timestamp ? new Date(position.timestamp).toISOString() : null,
          });
        },
        (error) => {
          reject(new Error("Tidak dapat mengakses lokasi: " + error.message));
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0,
        },
      );
    });
  };

  // Opens the mandatory-reason dialog and waits for the employee to either submit a
  // valid reason (resolves with the trimmed text) or cancel (resolves with null).
  // Nothing is saved while this promise is pending.
  const requestMandatoryReason = (type: "terlambat" | "pulang_cepat", durationText: string): Promise<string | null> => {
    return new Promise((resolve) => {
      lateReasonResolverRef.current = resolve;
      setLateReasonDialog({ open: true, type, durationText });
    });
  };

  const handleLateReasonConfirm = (reason: string) => {
    setLateReasonDialog((prev) => ({ ...prev, open: false }));
    lateReasonResolverRef.current?.(reason);
    lateReasonResolverRef.current = null;
  };

  const handleLateReasonCancel = () => {
    setLateReasonDialog((prev) => ({ ...prev, open: false }));
    lateReasonResolverRef.current?.(null);
    lateReasonResolverRef.current = null;
  };

  const handleCheckIn = async (photoUrl: string) => {
    if (profile?.account_status === "locked") {
      toast({
        title: "Account Locked",
        description: "Akun absensi Anda sementara dikunci. Silakan hubungi HR untuk proses pembinaan.",
        variant: "destructive",
      });
      return;
    }
    if (!profile?.id) return;
    setIsProcessing(true);
    try {
      // Step 1: Convert blob URL to blob for storage upload
      const response = await fetch(photoUrl);
      const blob = await response.blob();
      
      // Step 2: Get current location
      const location = await getCurrentLocation();

      // Step 3: Check distance from all office locations
      if (officeLocations.length === 0) {
        throw new Error("Lokasi kantor belum dikonfigurasi. Hubungi admin.");
      }

      // Check if user is a hybrid worker (can check in from anywhere)
      const isHybridWorker = isHybridWorkType(profile?.work_type);

      let nearestOffice: {
        name: string;
        distance: number;
        radius: number;
      } | null = null;
      
      for (const office of officeLocations) {
        const distance = calculateDistance(
          location.latitude,
          location.longitude,
          office.latitude,
          office.longitude,
        );
        if (!nearestOffice || distance < nearestOffice.distance) {
          nearestOffice = {
            name: office.name,
            distance,
            radius: office.radius,
          };
        }
      }

      // Only validate location for non-hybrid workers
      if (!isHybridWorker) {
        let isWithinRadius = false;
        for (const office of officeLocations) {
          const distance = calculateDistance(
            location.latitude,
            location.longitude,
            office.latitude,
            office.longitude,
          );
          if (distance <= office.radius) {
            isWithinRadius = true;
            break;
          }
        }

        if (!isWithinRadius) {
          const distances = officeLocations
            .map((office) => {
              const d = calculateDistance(location.latitude, location.longitude, office.latitude, office.longitude);
              return `${office.name}: ${Math.round(d)}m`;
            })
            .join(", ");
          toast({
            title: "Lokasi Tidak Valid",
            description: `Anda tidak berada di area kantor manapun. Jarak: ${distances}`,
            variant: "destructive",
          });
          setIsProcessing(false);
          return;
        }
      }

      const locationNote = isHybridWorker
        ? `Check-in Hybrid di ${nearestOffice?.name || 'lokasi'} (${Math.round(nearestOffice?.distance || 0)}m)`
        : `Check-in di ${nearestOffice?.name} (${Math.round(nearestOffice?.distance || 0)}m)`;

      // Step 4: Ask the server whether this check-in will be late BEFORE saving anything.
      // If it will, the reason dialog must be answered (or cancelled) before any photo
      // upload or INSERT happens.
      let photoPath: string | null = null;
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const { data: preview, error: previewError } = (await supabase.rpc("preview_attendance_status", {
          p_action: "checkin",
        })) as { data: AttendanceStatusPreview | null; error: any };
        if (previewError) {
          toast({
            title: "Gagal Memeriksa Status Absen",
            description: "Silakan coba lagi.",
            variant: "destructive",
          });
          return;
        }

        let reason: string | null = null;
        if (preview?.requires_reason) {
          reason = await requestMandatoryReason("terlambat", `Perkiraan terlambat ${preview.late_minutes || 0} menit`);
          if (reason === null) {
            toast({
              title: "Absen Dibatalkan",
              description: "Absen dibatalkan dan belum tercatat. Silakan absen ulang dan isi alasan.",
            });
            return;
          }
        }

        // Step 5: Upload photo only once the reason step (if any) is settled.
        if (photoPath === null) {
          photoPath = await uploadAttendancePhoto(blob, profile.id, 'checkin');
        }

        // The database supplies the timestamp, lateness and status, never the phone clock.
        try {
          await completeCheckIn({
            user_id: profile.id,
            check_in_latitude: location.latitude,
            check_in_longitude: location.longitude,
            check_in_gps_accuracy: location.accuracy,
            check_in_gps_timestamp: location.timestamp,
            check_in_photo_url: photoPath,
            check_in_reason: reason,
            gps_validated: !isHybridWorker,
            face_recognition_validated: false,
            status: "hadir",
            notes: locationNote,
          }, nearestOffice, isHybridWorker);
          return;
        } catch (saveError: any) {
          const saveMessage = saveError?.message || "";
          if (saveMessage.includes("ALASAN_WAJIB_TERLAMBAT") && attempt < maxAttempts) {
            continue; // server timing shifted between preview and save; ask again
          }
          toast({
            title: "Check-In Gagal",
            description: describeAttendanceError(saveError),
            variant: "destructive",
          });
          return;
        }
      }
    } catch (error: any) {
      toast({
        title: "Check-In Gagal",
        description: describeAttendanceError(error),
        variant: "destructive",
      });
    } finally {
      setIsProcessing(false);
    }
  };
  const handleCheckOut = async (photoUrl: string) => {
    if (!profile?.id) return;
    setIsProcessing(true);
    try {
      // Step 1: Convert blob URL to blob for storage upload
      const response = await fetch(photoUrl);
      const blob = await response.blob();

      // Step 2: Get location and validate
      const location = await getCurrentLocation();

      // Check if user is a hybrid worker (can check out from anywhere)
      const isHybridWorker = isHybridWorkType(profile?.work_type);

      // Find nearest office for notes
      let nearestOffice: {
        name: string;
        distance: number;
        radius: number;
      } | null = null;
      for (const office of officeLocations) {
        const distance = calculateDistance(
          location.latitude,
          location.longitude,
          office.latitude,
          office.longitude,
        );
        if (!nearestOffice || distance < nearestOffice.distance) {
          nearestOffice = {
            name: office.name,
            distance,
            radius: office.radius,
          };
        }
      }

      // Only validate location for non-hybrid workers
      if (!isHybridWorker) {
        let isWithinRadius = false;
        for (const office of officeLocations) {
          const distance = calculateDistance(
            location.latitude,
            location.longitude,
            office.latitude,
            office.longitude,
          );
          if (distance <= office.radius) {
            isWithinRadius = true;
            break;
          }
        }

        if (!isWithinRadius) {
          const distances = officeLocations
            .map((office) => {
              const d = calculateDistance(location.latitude, location.longitude, office.latitude, office.longitude);
              return `${office.name}: ${Math.round(d)}m`;
            })
            .join(", ");
          toast({
            title: "Lokasi Tidak Valid",
            description: `Anda tidak berada di area kantor manapun. Jarak: ${distances}`,
            variant: "destructive",
          });
          setIsProcessing(false);
          return;
        }
      }

      const checkoutLocationNote = isHybridWorker
        ? `${todayAttendance.notes || ''}, Check-out Hybrid di ${nearestOffice?.name || 'lokasi'} (${Math.round(nearestOffice?.distance || 0)}m)`
        : `${todayAttendance.notes || ''}, Check-out di ${nearestOffice?.name || 'lokasi'} (${Math.round(nearestOffice?.distance || 0)}m)`;

      // Step 3: Ask the server whether this check-out will be early BEFORE saving
      // anything. If it will, the reason dialog must be answered (or cancelled) before
      // any photo upload or UPDATE happens.
      let photoPath: string | null = null;
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const { data: preview, error: previewError } = (await supabase.rpc("preview_attendance_status", {
          p_action: "checkout",
        })) as { data: AttendanceStatusPreview | null; error: any };
        if (previewError) {
          toast({
            title: "Gagal Memeriksa Status Absen",
            description: "Silakan coba lagi.",
            variant: "destructive",
          });
          return;
        }

        let reason: string | null = null;
        if (preview?.requires_reason) {
          reason = await requestMandatoryReason("pulang_cepat", "Pulang lebih awal dari jadwal");
          if (reason === null) {
            toast({
              title: "Absen Dibatalkan",
              description: "Absen dibatalkan dan belum tercatat. Silakan absen ulang dan isi alasan.",
            });
            return;
          }
        }

        // Step 4: Upload photo only once the reason step (if any) is settled.
        if (photoPath === null) {
          photoPath = await uploadAttendancePhoto(blob, profile.id, 'checkout');
        }

        try {
          await completeCheckOut({
            // A non-null value requests checkout; the database replaces it with server time.
            check_out_time: new Date().toISOString(),
            check_out_latitude: location.latitude,
            check_out_longitude: location.longitude,
            check_out_gps_accuracy: location.accuracy,
            check_out_gps_timestamp: location.timestamp,
            check_out_photo_url: photoPath,
            check_out_reason: reason,
            notes: reason ? `${checkoutLocationNote} | Alasan: ${reason}` : checkoutLocationNote,
          }, todayAttendance.id);
          return;
        } catch (saveError: any) {
          const saveMessage = saveError?.message || "";
          if (saveMessage.includes("ALASAN_WAJIB_PULANG_CEPAT") && attempt < maxAttempts) {
            continue; // server timing shifted between preview and save; ask again
          }
          toast({
            title: "Check-Out Gagal",
            description: describeAttendanceError(saveError),
            variant: "destructive",
          });
          return;
        }
      }
    } catch (error: any) {
      toast({
        title: "Check-Out Gagal",
        description: describeAttendanceError(error),
        variant: "destructive",
      });
    } finally {
      setIsProcessing(false);
    }
  };
  // Errors propagate to the caller (handleCheckIn/handleCheckOut), which decides
  // whether to retry (server-side reason rejection) or show a final toast.
  const completeCheckIn = async (insertData: any, nearestOffice: any, isHybridWorker: boolean) => {
    const { data, error } = await supabase
      .from("attendance")
      .insert([insertData])
      .select()
      .single();

    if (error) throw error;

    setIsCheckedIn(true);
    setTodayAttendance(data);
    setCheckInTime(
      new Date(data.check_in_time).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Jakarta",
      }),
    );
    toast({
      title: "Check-In Berhasil",
      description: isHybridWorker
        ? `Check-in Hybrid berhasil! Lokasi: ${nearestOffice?.name || 'Lokasi saat ini'}`
        : `Terima kasih! Check-in di ${nearestOffice?.name} (${Math.round(nearestOffice?.distance || 0)}m)`,
    });
    fetchRecentAttendance();
    return data;
  };

  const completeCheckOut = async (updateData: any, attendanceId: string) => {
    const { data: updatedData, error } = await supabase
      .from("attendance")
      .update(updateData)
      .eq("id", attendanceId)
      .select()
      .single();

    if (error) throw error;

    setTodayAttendance(updatedData);
    toast({
      title: "Check-Out Berhasil",
      description:
        updatedData.status === "pulang_cepat" ? "Anda pulang lebih awal dari jadwal" : "Sampai jumpa besok!",
    });
    fetchRecentAttendance();
    return updatedData;
  };

  const formatStatus = (status: string) => {
    const statusMap: Record<string, string> = {
      hadir: "Hadir",
      terlambat: "Terlambat",
      pulang_cepat: "Pulang Cepat",
      tidak_hadir: "Tidak Hadir",
    };
    return statusMap[status] || status;
  };
  return (
    <div className="min-h-screen bg-gradient-to-br from-primary/5 via-background to-accent/10 pb-24">
      {/* Fixed Header with Marquee */}
      <div className="fixed top-0 left-0 right-0 z-50 bg-card" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <MarqueeBanner />
        <header className="bg-card border-b border-border">
          <div className="container mx-auto px-4 py-3 flex items-center justify-between">
            <img src={logo} alt="Kemika" className="h-10 object-contain" />
            <Button variant="ghost" size="icon" onClick={signOut}>
              <LogOut className="h-5 w-5" />
            </Button>
          </div>
        </header>
      </div>

      <div className="container mx-auto px-4 pt-24 pb-6 max-w-lg space-y-6">
        {/* Welcome Card with Profile */}
        <Card>
          <CardHeader className="pb-4 bg-[#049466]/[0.04]">
            <div className="flex items-center gap-4">
              <Avatar className="h-16 w-16 ring-2 ring-primary/20">
                <AvatarImage src={profile?.photo_url || undefined} alt={profile?.full_name} />
                <AvatarFallback className="bg-primary/10 text-primary text-lg">
                  {profile?.full_name
                    ?.split(" ")
                    .map((n) => n[0])
                    .join("")
                    .toUpperCase()
                    .slice(0, 2) || <User className="h-8 w-8" />}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <CardTitle className="text-xl">
                  Assalamualaikum,
                  <br />
                  {profile?.full_name || "User"}!
                </CardTitle>
                <p className="text-sm text-muted-foreground mt-1">{profile?.jabatan || "Karyawan"}</p>
              </div>
            </div>
          </CardHeader>
        </Card>

        {/* Banner blokir/peringatan absen karena mobil belum dikembalikan */}
        {!isAdmin && vehicleBlockStatus && (
          <Card className={vehicleBlockStatus.blocked ? "border-destructive bg-destructive/5" : "border-amber-400 bg-amber-500/5"}>
            <CardContent className="py-4 flex items-start gap-3">
              <AlertTriangle className={`h-5 w-5 shrink-0 mt-0.5 ${vehicleBlockStatus.blocked ? "text-destructive" : "text-amber-600"}`} />
              <div className="flex-1 space-y-1">
                <p className="text-sm font-medium">
                  {vehicleBlockStatus.blocked
                    ? "Absen Anda diblokir karena kendaraan belum dikembalikan."
                    : "Kendaraan belum dikembalikan. Selesaikan hari ini agar absen Anda tidak diblokir."}
                </p>
                {vehicleBlockStatus.booking_id && (
                  <Button
                    size="sm"
                    variant={vehicleBlockStatus.blocked ? "destructive" : "outline"}
                    onClick={() => navigate(`/employee/vehicles/${vehicleBlockStatus.booking_id}`)}
                  >
                    <Car className="h-4 w-4 mr-1" /> Selesaikan pengembalian
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Check-In/Out Card - Hidden for Admin */}
        {isAdmin ? (
          <Card className="border-primary/20 bg-primary/5">
            <CardContent className="pt-6 space-y-4">
              {/* Real-time Clock */}
              <div className="text-center">
                <div className="text-4xl font-bold text-primary tabular-nums tracking-wider">
                  {currentTime.getHours().toString().padStart(2, "0")}
                  <span className="animate-pulse">.</span>
                  {currentTime.getMinutes().toString().padStart(2, "0")}
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  {currentTime.toLocaleDateString("id-ID", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </p>
              </div>
              
              <div className="text-center py-4">
                <div className="inline-flex items-center gap-2 px-4 py-2 bg-primary/10 rounded-lg">
                  <CheckCircle2 className="h-5 w-5 text-primary" />
                  <span className="text-sm font-medium text-primary">
                    Admin tidak perlu melakukan absensi
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Akun admin dikecualikan dari sistem absensi harian
                </p>
              </div>
            </CardContent>
          </Card>
        ) : profile?.account_status === "locked" && !(todayAttendance && !todayAttendance.check_out_time) ? (
          <AccountLockedCard userId={profile.id} />
        ) : (
          <Card>
            <CardContent className="pt-6 space-y-4">
              {/* Real-time Clock */}
              <div className="text-center">
                <div className="text-4xl font-bold text-primary tabular-nums tracking-wider">
                  {currentTime.getHours().toString().padStart(2, "0")}
                  <span className="animate-pulse">.</span>
                  {currentTime.getMinutes().toString().padStart(2, "0")}
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  {currentTime.toLocaleDateString("id-ID", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </p>
              </div>

              {/* GPS Status */}
              <div className="flex items-center justify-center gap-2 text-sm">
                {gpsStatus === "loading" && (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    <span className="text-muted-foreground">Mendeteksi lokasi...</span>
                  </>
                )}
                {gpsStatus === "success" && nearestOffice && (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-green-500" />
                    <span className="text-muted-foreground">
                      {nearestOffice.name} •{" "}
                      <span className={nearestOffice.distance <= 100 ? "text-green-600 font-medium" : "text-destructive"}>
                        {Math.round(nearestOffice.distance)}m
                      </span>
                    </span>
                  </>
                )}
                {gpsStatus === "error" && (
                  <>
                    <XCircle className="h-4 w-4 text-destructive" />
                    <span className="text-destructive">Gagal mendeteksi lokasi</span>
                  </>
                )}
                {gpsStatus === "idle" && (
                  <>
                    <MapPin className="h-4 w-4 text-muted-foreground" />
                    <span className="text-muted-foreground">GPS akan divalidasi</span>
                  </>
                )}
              </div>

              {/* Work Hours Info */}
              {workHours && (
                <div className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-accent/50 border border-border">
                  <Clock className="h-4 w-4 text-primary shrink-0" />
                  <span className="text-xs text-muted-foreground">
                    Jam kerja hari ini:{" "}
                    <span className="font-semibold text-foreground">
                      {workHours.check_in_start || "08:00"} - {workHours.check_out_end || "17:00"}
                    </span>
                    <span className="ml-1 text-muted-foreground">
                      (toleransi terlambat {workHours.late_tolerance_minutes || 0} menit)
                    </span>
                  </span>
                </div>
              )}

              {/* Check-in/Check-out Time Pills */}
              <div className="flex gap-2">
                <div className="flex-1 bg-primary/10 rounded-lg px-5 py-2 pl-[5px] pr-[26px]">
                  <span className="font-medium text-foreground text-xs">
                    Check-in:{" "}
                    {todayAttendance?.check_in_time ? (
                      <span className="text-primary font-semibold">
                        {new Date(todayAttendance.check_in_time).toLocaleTimeString("id-ID", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </span>
                </div>
                <div className="flex-1 rounded-lg px-5 py-2 pl-[5px] pr-[24px] bg-red-100">
                  <span className="font-medium text-foreground text-xs">
                    Check-out:{" "}
                    {todayAttendance?.check_out_time ? (
                      <span className="text-primary font-semibold">
                        {new Date(todayAttendance.check_out_time).toLocaleTimeString("id-ID", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </span>
                </div>
              </div>

              {/* Action Button */}
              {todayAttendance?.check_out_time ? (
                <div className="text-center py-3 text-muted-foreground">Absensi hari ini selesai</div>
              ) : todayAttendance ? (
                <Button
                  onClick={() => {
                    setCameraMode("checkout");
                    setShowCamera(true);
                  }}
                  disabled={isProcessing}
                  className="w-full h-10 font-semibold text-lg bg-primary hover:bg-primary/90"
                >
                  <Camera className="h-5 w-5 mr-2" />
                  {isProcessing ? "Memproses..." : "Check Out"}
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setCameraMode("checkin");
                    setShowCamera(true);
                  }}
                  disabled={isProcessing}
                  className="w-full h-10 font-semibold bg-primary hover:bg-primary/90 text-base"
                >
                  <Camera className="h-5 w-5 mr-2" />
                  {isProcessing ? "Memproses..." : "Check In"}
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {/* Stats Card */}
        <Card className="bg-primary/5 border-primary/20">
          <CardContent className="p-4">
            <div className="grid grid-cols-2 gap-4">
              <div
                className="flex items-center gap-3 p-3 bg-card rounded-lg cursor-pointer hover:shadow-md transition-shadow"
                onClick={() => navigate("/employee/leave-request")}
              >
                <div className="p-2 bg-blue-500/10 rounded-lg">
                  <Calendar className="h-5 w-5 text-blue-600" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Cuti</span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                  {annualNotYetDate ? (
                    <p className="text-xs font-medium text-muted-foreground">
                      {t("leaveEligibility.info.annualNotYet", { date: new Date(`${annualNotYetDate}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) })}
                    </p>
                  ) : (
                    <p className="text-lg font-bold text-primary">
                      {stats.leaveBalance}/{stats.leaveTotal}
                    </p>
                  )}
                </div>
              </div>
              <div
                className="flex items-center gap-3 p-3 bg-card rounded-lg cursor-pointer hover:shadow-md transition-shadow"
                onClick={() => navigate("/employee/attendance-history")}
              >
                <div className="p-2 bg-green-500/10 rounded-lg">
                  <User className="h-5 w-5 text-green-600" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Kehadiran</span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <p className="text-lg font-bold text-primary">Lihat</p>
                </div>
              </div>
              <div
                className="flex items-center gap-3 p-3 bg-card rounded-lg cursor-pointer hover:shadow-md transition-shadow"
                onClick={() => navigate("/employee/request-history")}
              >
                <div className="p-2 bg-orange-500/10 rounded-lg">
                  <FileText className="h-5 w-5 text-orange-600" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Riwayat</span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <p className="text-lg font-bold text-primary">Lihat</p>
                </div>
              </div>
              <div
                className="flex items-center gap-3 p-3 bg-card rounded-lg cursor-pointer hover:shadow-md transition-shadow"
                onClick={() => navigate("/employee/performance")}
              >
                <div className="p-2 bg-purple-500/10 rounded-lg">
                  <User className="h-5 w-5 text-purple-600" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Performa</span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <p className="text-lg font-bold text-primary">Lihat</p>
                </div>
              </div>
        </div>
          </CardContent>
        </Card>


        {/* My Delegated Tasks - Tugas yang didelegasikan ke saya */}
        <MyDelegatedTasks />

        {/* Langkah berikutnya kendaraan — tepat di atas kalender */}
        <TodayVehicleCard />

        {/* Company Calendar */}
        <div>
          <CompanyCalendar activeTab={calendarTab} onTabChange={setCalendarTab} />
        </div>
      </div>

      <EmployeeBottomNav />
      <PWAInstallPrompt />

      <CameraCapture
        isOpen={showCamera}
        onClose={() => setShowCamera(false)}
        onCapture={(photoUrl) => {
          if (cameraMode === "checkin") {
            handleCheckIn(photoUrl);
          } else {
            handleCheckOut(photoUrl);
          }
        }}
        title={cameraMode === "checkin" ? "Check-In" : "Check-Out"}
      />

      <LateReasonDialog
        open={lateReasonDialog.open}
        type={lateReasonDialog.type}
        durationText={lateReasonDialog.durationText}
        minLength={MIN_LATE_REASON_LENGTH}
        onConfirm={handleLateReasonConfirm}
        onCancel={handleLateReasonCancel}
      />
    </div>
  );
};
export default EmployeeView;
