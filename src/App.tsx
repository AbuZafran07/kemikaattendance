import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { FCMNotifications } from "./components/FCMNotifications";
import Login from "./pages/Login";
import LandingPage from "./pages/LandingPage";
import Dashboard from "./pages/Dashboard";
import Employees from "./pages/Employees";
import Attendance from "./pages/Attendance";
import Leave from "./pages/Leave";
import Overtime from "./pages/Overtime";
import Reports from "./pages/Reports";
import EmployeeReports from "./pages/EmployeeReports";
import Settings from "./pages/Settings";
import Notifications from "./pages/Notifications";
import EmployeeView from "./pages/EmployeeView";
import FaceEnrollment from "./pages/FaceEnrollment";
import AttendanceHistory from "./pages/AttendanceHistory";
import PerformanceDashboard from "./pages/PerformanceDashboard";
import NotificationSettings from "./pages/NotificationSettings";
import LeaveRequest from "./pages/LeaveRequest";
import OvertimeRequest from "./pages/OvertimeRequest";
import OfficeSettings from "./pages/OfficeSettings";
import WorkHoursSettings from "./pages/WorkHoursSettings";
import LeaveSettings from "./pages/LeaveSettings";
import OvertimeSettings from "./pages/OvertimeSettings";
import SpecialWorkHoursSettings from "./pages/SpecialWorkHoursSettings";
import ResetPassword from "./pages/ResetPassword";
import NotFound from "./pages/NotFound";
import KPI from "./pages/KPI";
import EmployeeKPI from "./pages/EmployeeKPI";
import KPIRecap from "./pages/KPIRecap";
import EmployeeSelfService from "./pages/EmployeeSelfService";
import EmployeeNotifications from "./pages/EmployeeNotifications";
import RequestHistory from "./pages/RequestHistory";
import EmployeeProfile from "./pages/EmployeeProfile";
import BusinessTravelRequest from "./pages/BusinessTravelRequest";
import BusinessTravelHistory from "./pages/BusinessTravelHistory";
import BusinessTravel from "./pages/BusinessTravel";
import AttendanceAllowanceSettings from "./pages/AttendanceAllowanceSettings";
import AttendanceDisciplineSettings from "./pages/AttendanceDisciplineSettings";
import SpecialLeaveTypesSettings from "./pages/SpecialLeaveTypesSettings";
import PolicyParameters from "./pages/PolicyParameters";
import AttendanceAllowanceReport from "./pages/AttendanceAllowanceReport";
import BusinessTravelAllowanceSettings from "./pages/BusinessTravelAllowanceSettings";
import AttendanceAuditLog from "./pages/AttendanceAuditLog";
import AttendanceSecurityReview from "./pages/AttendanceSecurityReview";
import LupaAbsenAuditLog from "./pages/LupaAbsenAuditLog";
import ApprovalAuditLog from "./pages/ApprovalAuditLog";
import EmployeeCoaching from "./pages/EmployeeCoaching";
import Payroll from "./pages/Payroll";
import LoanManagement from "./pages/LoanManagement";
import EmployeePayrollHistory from "./pages/EmployeePayrollHistory";
import EmployeeLoanHistory from "./pages/EmployeeLoanHistory";
import TERManagement from "./pages/TERManagement";
import BuktiPotong1721A1 from "./pages/BuktiPotong1721A1";
import ResignTaxReconciliation from "./pages/ResignTaxReconciliation";
import PPh21Report from "./pages/PPh21Report";
import BPJSReport from "./pages/BPJSReport";
import SeveranceReserveReport from "./pages/SeveranceReserveReport";
import DisciplineFines from "./pages/DisciplineFines";
import PayrollAnalytics from "./pages/PayrollAnalytics";
import PayrollAuditLog from "./pages/PayrollAuditLog";
import AnnouncementManagement from "./pages/AnnouncementManagement";
import CompanyBankSettings from "./pages/CompanyBankSettings";
import BPJSSettings from "./pages/BPJSSettings";
import PTKPSettings from "./pages/PTKPSettings";
import BiayaJabatanSettings from "./pages/BiayaJabatanSettings";
import PPh21BracketsSettings from "./pages/PPh21BracketsSettings";
import BackupRestore from "./pages/BackupRestore";
import DepartmentJabatanSettings from "./pages/DepartmentJabatanSettings";
import HolidayEventSettings from "./pages/HolidayEventSettings";
import ContractNotifications from "./pages/ContractNotifications";
import OrgChart from "./pages/OrgChart";
import Training from "./pages/Training";
import EmployeeTrainingPage from "./pages/EmployeeTraining";
import AssetManagement from "./pages/AssetManagement";
import ExitManagement from "./pages/ExitManagement";
import VehicleBooking from "./pages/VehicleBooking";
import MyVehicleBookings from "./pages/MyVehicleBookings";
import VehicleBookingDetail from "./pages/VehicleBookingDetail";
import VehicleHandover from "./pages/VehicleHandover";
import VehicleManagement from "./pages/VehicleManagement";
import OAuthConsent from "./pages/OAuthConsent";

const queryClient = new QueryClient();
const App = () => <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <FCMNotifications />
          <Routes>
            <Route path="/.lovable/oauth/consent" element={<OAuthConsent />} />
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<Login />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/dashboard" element={<ProtectedRoute requireAdmin><Dashboard /></ProtectedRoute>} />
            <Route path="/dashboard/employees" element={<ProtectedRoute requireAdmin><Employees /></ProtectedRoute>} />
            <Route path="/dashboard/attendance" element={<ProtectedRoute requireAdmin><Attendance /></ProtectedRoute>} />
            <Route path="/dashboard/leave" element={<ProtectedRoute requireAdmin><Leave /></ProtectedRoute>} />
            <Route path="/dashboard/overtime" element={<ProtectedRoute requireAdmin><Overtime /></ProtectedRoute>} />
            <Route path="/dashboard/business-travel" element={<ProtectedRoute requireAdmin><BusinessTravel /></ProtectedRoute>} />
            <Route path="/dashboard/reports" element={<ProtectedRoute requireAdmin><Reports /></ProtectedRoute>} />
            <Route path="/dashboard/reports/employee" element={<ProtectedRoute requireAdmin><EmployeeReports /></ProtectedRoute>} />
            <Route path="/dashboard/settings" element={<ProtectedRoute requireAdmin><Settings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/office" element={<ProtectedRoute requireAdmin><OfficeSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/work-hours" element={<ProtectedRoute requireAdmin><WorkHoursSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/special-work-hours" element={<ProtectedRoute requireAdmin><SpecialWorkHoursSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/leave" element={<ProtectedRoute requireAdmin><LeaveSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/overtime" element={<ProtectedRoute requireAdmin><OvertimeSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/attendance-allowance" element={<ProtectedRoute requireAdmin><AttendanceAllowanceSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/business-travel-allowance" element={<ProtectedRoute requireAdmin><BusinessTravelAllowanceSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/attendance-discipline" element={<ProtectedRoute requireAdmin><AttendanceDisciplineSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/special-leave-types" element={<ProtectedRoute requireAdmin><SpecialLeaveTypesSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/policy-parameters" element={<ProtectedRoute requireAdmin><PolicyParameters /></ProtectedRoute>} />
            <Route path="/dashboard/reports/attendance-allowance" element={<ProtectedRoute requireAdmin><AttendanceAllowanceReport /></ProtectedRoute>} />
            <Route path="/dashboard/attendance/audit-log" element={<ProtectedRoute requireAdmin><AttendanceAuditLog /></ProtectedRoute>} />
            <Route path="/dashboard/attendance/security-review" element={<ProtectedRoute requireAdmin><AttendanceSecurityReview /></ProtectedRoute>} />
            <Route path="/dashboard/attendance/lupa-absen-log" element={<ProtectedRoute requireAdmin><LupaAbsenAuditLog /></ProtectedRoute>} />
            {/* Alasan Telat & Disiplin Absensi sekarang jadi tab di halaman Absensi; rute lama diarahkan ke tab yang sesuai supaya bookmark lama tidak rusak. */}
            <Route path="/dashboard/attendance/late-reasons" element={<Navigate to="/dashboard/attendance?tab=late-reasons" replace />} />
            <Route path="/dashboard/coaching" element={<ProtectedRoute requireAdmin><EmployeeCoaching /></ProtectedRoute>} />
            <Route path="/dashboard/attendance-discipline" element={<Navigate to="/dashboard/attendance?tab=discipline" replace />} />
            <Route path="/dashboard/approval-audit-log" element={<ProtectedRoute requireAdmin><ApprovalAuditLog /></ProtectedRoute>} />
            <Route path="/dashboard/payroll" element={<ProtectedRoute requireAdmin><Payroll /></ProtectedRoute>} />
            <Route path="/dashboard/loans" element={<ProtectedRoute requireAdmin><LoanManagement /></ProtectedRoute>} />
            <Route path="/dashboard/ter-management" element={<ProtectedRoute requireAdmin><TERManagement /></ProtectedRoute>} />
            <Route path="/dashboard/bukti-potong" element={<ProtectedRoute requireAdmin><BuktiPotong1721A1 /></ProtectedRoute>} />
            <Route path="/dashboard/rekonsiliasi-resign" element={<ProtectedRoute requireAdmin><ResignTaxReconciliation /></ProtectedRoute>} />
            <Route path="/dashboard/reports/pph21" element={<ProtectedRoute requireAdmin><PPh21Report /></ProtectedRoute>} />
            <Route path="/dashboard/reports/bpjs" element={<ProtectedRoute requireAdmin><BPJSReport /></ProtectedRoute>} />
            <Route path="/dashboard/reports/severance-reserve" element={<ProtectedRoute requireAdmin><SeveranceReserveReport /></ProtectedRoute>} />
            <Route path="/dashboard/discipline-fines" element={<ProtectedRoute requireAdmin><DisciplineFines /></ProtectedRoute>} />
            <Route path="/dashboard/payroll-analytics" element={<ProtectedRoute requireAdmin><PayrollAnalytics /></ProtectedRoute>} />
            <Route path="/dashboard/payroll-audit-log" element={<ProtectedRoute requireAdmin><PayrollAuditLog /></ProtectedRoute>} />
            <Route path="/dashboard/announcements" element={<ProtectedRoute requireAdmin><AnnouncementManagement /></ProtectedRoute>} />
            <Route path="/dashboard/notifications" element={<ProtectedRoute requireAdmin><Notifications /></ProtectedRoute>} />
            <Route path="/dashboard/contract-notifications" element={<ProtectedRoute requireAdmin><ContractNotifications /></ProtectedRoute>} />
            <Route path="/dashboard/org-chart" element={<ProtectedRoute requireAdmin><OrgChart /></ProtectedRoute>} />
            <Route path="/dashboard/training" element={<ProtectedRoute requireAdmin><Training /></ProtectedRoute>} />
            <Route path="/dashboard/assets" element={<ProtectedRoute requireAdmin><AssetManagement /></ProtectedRoute>} />
            <Route path="/dashboard/exit-management" element={<ProtectedRoute requireAdmin><ExitManagement /></ProtectedRoute>} />
            <Route path="/dashboard/vehicles" element={<ProtectedRoute><VehicleManagement /></ProtectedRoute>} />
            <Route path="/employee/training" element={<ProtectedRoute><EmployeeTrainingPage /></ProtectedRoute>} />
            <Route path="/employee" element={<ProtectedRoute><EmployeeView /></ProtectedRoute>} />
            <Route path="/employee/face-enrollment" element={<ProtectedRoute><FaceEnrollment /></ProtectedRoute>} />
            <Route path="/employee/leave-request" element={<ProtectedRoute><LeaveRequest /></ProtectedRoute>} />
            <Route path="/employee/overtime-request" element={<ProtectedRoute><OvertimeRequest /></ProtectedRoute>} />
            <Route path="/employee/business-travel" element={<ProtectedRoute><BusinessTravelRequest /></ProtectedRoute>} />
            <Route path="/employee/business-travel-history" element={<ProtectedRoute><BusinessTravelHistory /></ProtectedRoute>} />
            <Route path="/employee/attendance-history" element={<ProtectedRoute><AttendanceHistory /></ProtectedRoute>} />
            <Route path="/employee/performance" element={<ProtectedRoute><PerformanceDashboard /></ProtectedRoute>} />
            <Route path="/employee/self-service" element={<ProtectedRoute><EmployeeSelfService /></ProtectedRoute>} />
            <Route path="/employee/notifications" element={<ProtectedRoute><EmployeeNotifications /></ProtectedRoute>} />
            <Route path="/employee/request-history" element={<ProtectedRoute><RequestHistory /></ProtectedRoute>} />
            <Route path="/employee/profile" element={<ProtectedRoute><EmployeeProfile /></ProtectedRoute>} />
            <Route path="/employee/payroll-history" element={<ProtectedRoute><EmployeePayrollHistory /></ProtectedRoute>} />
            <Route path="/employee/vehicles" element={<ProtectedRoute><VehicleBooking /></ProtectedRoute>} />
            <Route path="/employee/vehicles/my" element={<ProtectedRoute><MyVehicleBookings /></ProtectedRoute>} />
            <Route path="/employee/vehicles/:id" element={<ProtectedRoute><VehicleBookingDetail /></ProtectedRoute>} />
            <Route path="/employee/vehicles/:id/ambil-kunci" element={<ProtectedRoute><VehicleHandover key="pickup" mode="pickup" /></ProtectedRoute>} />
            <Route path="/employee/vehicles/:id/pengembalian" element={<ProtectedRoute><VehicleHandover key="return" mode="return" /></ProtectedRoute>} />
            <Route path="/employee/loans" element={<ProtectedRoute><EmployeeLoanHistory /></ProtectedRoute>} />
            <Route path="/dashboard/settings/notifications" element={<ProtectedRoute requireAdmin><NotificationSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/company-bank" element={<ProtectedRoute requireAdmin><CompanyBankSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/bpjs" element={<ProtectedRoute requireAdmin><BPJSSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/ptkp" element={<ProtectedRoute requireAdmin><PTKPSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/biaya-jabatan" element={<ProtectedRoute requireAdmin><BiayaJabatanSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/pph21-brackets" element={<ProtectedRoute requireAdmin><PPh21BracketsSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/backup" element={<ProtectedRoute requireAdmin><BackupRestore /></ProtectedRoute>} />
            <Route path="/dashboard/settings/department-jabatan" element={<ProtectedRoute requireAdmin><DepartmentJabatanSettings /></ProtectedRoute>} />
            <Route path="/dashboard/settings/holidays" element={<ProtectedRoute requireAdmin><HolidayEventSettings /></ProtectedRoute>} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="/dashboard/kpi" element={<ProtectedRoute requireAdmin><KPI /></ProtectedRoute>} />
            <Route path="/dashboard/kpi-recap" element={<ProtectedRoute requireAdmin><KPIRecap /></ProtectedRoute>} />
            <Route path="/employee/kpi" element={<ProtectedRoute><EmployeeKPI /></ProtectedRoute>} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>;
export default App;
