export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      account_locks: {
        Row: {
          coaching_id: string | null
          created_at: string
          id: string
          locked_at: string
          reason: string
          status: string
          unlock_letter_id: string | null
          unlocked_at: string | null
          unlocked_by: string | null
          user_id: string
          violation_count_at_lock: number
        }
        ComputedFields: never
        Insert: {
          coaching_id?: string | null
          created_at?: string
          id?: string
          locked_at?: string
          reason: string
          status?: string
          unlock_letter_id?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          user_id: string
          violation_count_at_lock: number
        }
        Update: {
          coaching_id?: string | null
          created_at?: string
          id?: string
          locked_at?: string
          reason?: string
          status?: string
          unlock_letter_id?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          user_id?: string
          violation_count_at_lock?: number
        }
        Relationships: [
          {
            foreignKeyName: "account_locks_coaching_id_fkey"
            columns: ["coaching_id"]
            isOneToOne: false
            referencedRelation: "employee_coaching"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_locks_unlock_letter_fkey"
            columns: ["unlock_letter_id"]
            isOneToOne: false
            referencedRelation: "account_unlock_letters"
            referencedColumns: ["id"]
          },
        ]
      }
      account_unlock_letters: {
        Row: {
          created_at: string
          document_url: string | null
          employee_signature_data: string
          employee_signed_at: string
          hr_signature_data: string | null
          hr_signed_at: string | null
          hr_signed_by: string | null
          id: string
          letter_number: string
          lock_id: string
          rejection_reason: string | null
          statement_text: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_url?: string | null
          employee_signature_data: string
          employee_signed_at?: string
          hr_signature_data?: string | null
          hr_signed_at?: string | null
          hr_signed_by?: string | null
          id?: string
          letter_number: string
          lock_id: string
          rejection_reason?: string | null
          statement_text: string
          status?: string
          user_id: string
        }
        Update: {
          created_at?: string
          document_url?: string | null
          employee_signature_data?: string
          employee_signed_at?: string
          hr_signature_data?: string | null
          hr_signed_at?: string | null
          hr_signed_by?: string | null
          id?: string
          letter_number?: string
          lock_id?: string
          rejection_reason?: string | null
          statement_text?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_unlock_letters_lock_id_fkey"
            columns: ["lock_id"]
            isOneToOne: false
            referencedRelation: "account_locks"
            referencedColumns: ["id"]
          },
        ]
      }
      approval_audit_logs: {
        Row: {
          action_type: string
          created_at: string
          details: Json | null
          id: string
          notes: string | null
          performed_by: string
          request_id: string
          request_type: string
          target_user_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          created_at?: string
          details?: Json | null
          id?: string
          notes?: string | null
          performed_by: string
          request_id: string
          request_type: string
          target_user_id: string
        }
        Update: {
          action_type?: string
          created_at?: string
          details?: Json | null
          id?: string
          notes?: string | null
          performed_by?: string
          request_id?: string
          request_type?: string
          target_user_id?: string
        }
        Relationships: []
      }
      asset_assignments: {
        Row: {
          asset_id: string
          assigned_at: string
          assigned_by: string | null
          condition_in: string | null
          condition_out: string | null
          created_at: string
          employee_id: string
          id: string
          notes: string | null
          returned_at: string | null
          returned_by: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          asset_id: string
          assigned_at?: string
          assigned_by?: string | null
          condition_in?: string | null
          condition_out?: string | null
          created_at?: string
          employee_id: string
          id?: string
          notes?: string | null
          returned_at?: string | null
          returned_by?: string | null
          updated_at?: string
        }
        Update: {
          asset_id?: string
          assigned_at?: string
          assigned_by?: string | null
          condition_in?: string | null
          condition_out?: string | null
          created_at?: string
          employee_id?: string
          id?: string
          notes?: string | null
          returned_at?: string | null
          returned_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "asset_assignments_asset_id_fkey"
            columns: ["asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
        ]
      }
      assets: {
        Row: {
          asset_code: string
          brand: string | null
          category: string
          condition: string
          created_at: string
          id: string
          name: string
          notes: string | null
          purchase_date: string | null
          purchase_price: number | null
          serial_number: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          asset_code: string
          brand?: string | null
          category: string
          condition?: string
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          purchase_date?: string | null
          purchase_price?: number | null
          serial_number?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          asset_code?: string
          brand?: string | null
          category?: string
          condition?: string
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          purchase_date?: string | null
          purchase_price?: number | null
          serial_number?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      attendance: {
        Row: {
          check_in_gps_accuracy: number | null
          check_in_gps_timestamp: string | null
          check_in_latitude: number
          check_in_longitude: number
          check_in_photo_url: string | null
          check_in_reason: string | null
          check_in_time: string
          check_out_gps_accuracy: number | null
          check_out_gps_timestamp: string | null
          check_out_latitude: number | null
          check_out_longitude: number | null
          check_out_photo_url: string | null
          check_out_reason: string | null
          check_out_time: string | null
          created_at: string
          duration_minutes: number | null
          face_recognition_validated: boolean | null
          gps_validated: boolean | null
          id: string
          late_minutes: number | null
          notes: string | null
          status: Database["public"]["Enums"]["attendance_status"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          check_in_gps_accuracy?: number | null
          check_in_gps_timestamp?: string | null
          check_in_latitude: number
          check_in_longitude: number
          check_in_photo_url?: string | null
          check_in_reason?: string | null
          check_in_time: string
          check_out_gps_accuracy?: number | null
          check_out_gps_timestamp?: string | null
          check_out_latitude?: number | null
          check_out_longitude?: number | null
          check_out_photo_url?: string | null
          check_out_reason?: string | null
          check_out_time?: string | null
          created_at?: string
          duration_minutes?: number | null
          face_recognition_validated?: boolean | null
          gps_validated?: boolean | null
          id?: string
          late_minutes?: number | null
          notes?: string | null
          status?: Database["public"]["Enums"]["attendance_status"]
          user_id: string
        }
        Update: {
          check_in_gps_accuracy?: number | null
          check_in_gps_timestamp?: string | null
          check_in_latitude?: number
          check_in_longitude?: number
          check_in_photo_url?: string | null
          check_in_reason?: string | null
          check_in_time?: string
          check_out_gps_accuracy?: number | null
          check_out_gps_timestamp?: string | null
          check_out_latitude?: number | null
          check_out_longitude?: number | null
          check_out_photo_url?: string | null
          check_out_reason?: string | null
          check_out_time?: string | null
          created_at?: string
          duration_minutes?: number | null
          face_recognition_validated?: boolean | null
          gps_validated?: boolean | null
          id?: string
          late_minutes?: number | null
          notes?: string | null
          status?: Database["public"]["Enums"]["attendance_status"]
          user_id?: string
        }
        Relationships: []
      }
      attendance_audit_logs: {
        Row: {
          action_type: string
          attendance_id: string | null
          changed_by: string
          created_at: string
          id: string
          new_data: Json | null
          old_data: NonNullable<Json>
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          action_type: string
          attendance_id?: string | null
          changed_by: string
          created_at?: string
          id?: string
          new_data?: Json | null
          old_data: NonNullable<Json>
          reason?: string | null
        }
        Update: {
          action_type?: string
          attendance_id?: string | null
          changed_by?: string
          created_at?: string
          id?: string
          new_data?: Json | null
          old_data?: NonNullable<Json>
          reason?: string | null
        }
        Relationships: []
      }
      attendance_notifications: {
        Row: {
          attendance_date: string | null
          attendance_id: string | null
          created_at: string
          event_key: string | null
          id: string
          is_read: boolean
          message: string
          notif_type: string
          push_attempts: number
          push_claim: string | null
          push_claimed_until: string | null
          push_invalid_token: string | null
          push_retry_after: string | null
          push_skipped_at: string | null
          pushed_at: string | null
          related_id: string | null
          target_role: string | null
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attendance_date?: string | null
          attendance_id?: string | null
          created_at?: string
          event_key?: string | null
          id?: string
          is_read?: boolean
          message: string
          notif_type: string
          push_attempts?: number
          push_claim?: string | null
          push_claimed_until?: string | null
          push_invalid_token?: string | null
          push_retry_after?: string | null
          push_skipped_at?: string | null
          pushed_at?: string | null
          related_id?: string | null
          target_role?: string | null
          title: string
          user_id: string
        }
        Update: {
          attendance_date?: string | null
          attendance_id?: string | null
          created_at?: string
          event_key?: string | null
          id?: string
          is_read?: boolean
          message?: string
          notif_type?: string
          push_attempts?: number
          push_claim?: string | null
          push_claimed_until?: string | null
          push_invalid_token?: string | null
          push_retry_after?: string | null
          push_skipped_at?: string | null
          pushed_at?: string | null
          related_id?: string | null
          target_role?: string | null
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      attendance_security_log: {
        Row: {
          attendance_id: string
          created_at: string
          event: string
          flags: string[]
          gps_accuracy: number | null
          gps_timestamp: string | null
          id: string
          ip_address: string | null
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attendance_id: string
          created_at?: string
          event: string
          flags?: string[]
          gps_accuracy?: number | null
          gps_timestamp?: string | null
          id?: string
          ip_address?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          user_id: string
        }
        Update: {
          attendance_id?: string
          created_at?: string
          event?: string
          flags?: string[]
          gps_accuracy?: number | null
          gps_timestamp?: string | null
          id?: string
          ip_address?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_security_log_attendance_id_fkey"
            columns: ["attendance_id"]
            isOneToOne: false
            referencedRelation: "attendance"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_violations: {
        Row: {
          attendance_id: string | null
          created_at: string
          created_by: string | null
          description: string | null
          discipline_level: string | null
          fine_amount: number
          fined: boolean
          id: string
          is_counted: boolean
          late_reason_id: string | null
          period_end: string | null
          period_occurrence: number | null
          source: string
          user_id: string
          violation_date: string
          violation_type: string
        }
        ComputedFields: never
        Insert: {
          attendance_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          discipline_level?: string | null
          fine_amount?: number
          fined?: boolean
          id?: string
          is_counted?: boolean
          late_reason_id?: string | null
          period_end?: string | null
          period_occurrence?: number | null
          source?: string
          user_id: string
          violation_date: string
          violation_type: string
        }
        Update: {
          attendance_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          discipline_level?: string | null
          fine_amount?: number
          fined?: boolean
          id?: string
          is_counted?: boolean
          late_reason_id?: string | null
          period_end?: string | null
          period_occurrence?: number | null
          source?: string
          user_id?: string
          violation_date?: string
          violation_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_violations_attendance_id_fkey"
            columns: ["attendance_id"]
            isOneToOne: false
            referencedRelation: "attendance"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_violations_late_reason_id_fkey"
            columns: ["late_reason_id"]
            isOneToOne: false
            referencedRelation: "late_reasons"
            referencedColumns: ["id"]
          },
        ]
      }
      backup_audit_logs: {
        Row: {
          action_type: string
          created_at: string
          details: Json | null
          file_name: string
          id: string
          notes: string | null
          performed_by: string
          records: number
          tables_affected: string[] | null
        }
        ComputedFields: never
        Insert: {
          action_type: string
          created_at?: string
          details?: Json | null
          file_name: string
          id?: string
          notes?: string | null
          performed_by?: string
          records?: number
          tables_affected?: string[] | null
        }
        Update: {
          action_type?: string
          created_at?: string
          details?: Json | null
          file_name?: string
          id?: string
          notes?: string | null
          performed_by?: string
          records?: number
          tables_affected?: string[] | null
        }
        Relationships: []
      }
      biometric_consent_records: {
        Row: {
          action_type: string
          consent_given: boolean
          consent_timestamp: string
          created_at: string
          faceio_facial_id: string | null
          id: string
          ip_address: string | null
          notes: string | null
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          consent_given: boolean
          consent_timestamp?: string
          created_at?: string
          faceio_facial_id?: string | null
          id?: string
          ip_address?: string | null
          notes?: string | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          action_type?: string
          consent_given?: boolean
          consent_timestamp?: string
          created_at?: string
          faceio_facial_id?: string | null
          id?: string
          ip_address?: string | null
          notes?: string | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      business_travel_requests: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          ca_document_url: string | null
          ca_number: string | null
          ca_uploaded_at: string | null
          created_at: string
          destination: string
          document_url: string | null
          end_date: string
          id: string
          notes: string | null
          purpose: string
          rejection_reason: string | null
          start_date: string
          status: Database["public"]["Enums"]["leave_status"]
          total_days: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          ca_document_url?: string | null
          ca_number?: string | null
          ca_uploaded_at?: string | null
          created_at?: string
          destination: string
          document_url?: string | null
          end_date: string
          id?: string
          notes?: string | null
          purpose: string
          rejection_reason?: string | null
          start_date: string
          status?: Database["public"]["Enums"]["leave_status"]
          total_days: number
          updated_at?: string
          user_id: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          ca_document_url?: string | null
          ca_number?: string | null
          ca_uploaded_at?: string | null
          created_at?: string
          destination?: string
          document_url?: string | null
          end_date?: string
          id?: string
          notes?: string | null
          purpose?: string
          rejection_reason?: string | null
          start_date?: string
          status?: Database["public"]["Enums"]["leave_status"]
          total_days?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      company_announcements: {
        Row: {
          content: string
          created_at: string
          created_by: string
          expire_at: string | null
          id: string
          is_active: boolean
          priority: number
          title: string
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          created_by: string
          expire_at?: string | null
          id?: string
          is_active?: boolean
          priority?: number
          title: string
          type?: string
          updated_at?: string
        }
        Update: {
          content?: string
          created_at?: string
          created_by?: string
          expire_at?: string | null
          id?: string
          is_active?: boolean
          priority?: number
          title?: string
          type?: string
          updated_at?: string
        }
        Relationships: []
      }
      company_events: {
        Row: {
          created_at: string
          created_by: string
          description: string | null
          end_date: string
          id: string
          start_date: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          description?: string | null
          end_date: string
          id?: string
          start_date: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          description?: string | null
          end_date?: string
          id?: string
          start_date?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      contract_history: {
        Row: {
          changes: Json | null
          contract_number: string | null
          contract_type: string | null
          created_at: string
          created_by: string | null
          disnaker_registered_date: string | null
          employee_id: string
          end_date: string | null
          id: string
          notes: string | null
          start_date: string | null
        }
        ComputedFields: never
        Insert: {
          changes?: Json | null
          contract_number?: string | null
          contract_type?: string | null
          created_at?: string
          created_by?: string | null
          disnaker_registered_date?: string | null
          employee_id: string
          end_date?: string | null
          id?: string
          notes?: string | null
          start_date?: string | null
        }
        Update: {
          changes?: Json | null
          contract_number?: string | null
          contract_type?: string | null
          created_at?: string
          created_by?: string | null
          disnaker_registered_date?: string | null
          employee_id?: string
          end_date?: string | null
          id?: string
          notes?: string | null
          start_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contract_history_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      contract_reminders_log: {
        Row: {
          channels: Json | null
          contract_end_date: string
          employee_id: string
          error_message: string | null
          id: string
          recipients: Json | null
          reminder_type: string
          sent_at: string
          status: string | null
        }
        ComputedFields: never
        Insert: {
          channels?: Json | null
          contract_end_date: string
          employee_id: string
          error_message?: string | null
          id?: string
          recipients?: Json | null
          reminder_type: string
          sent_at?: string
          status?: string | null
        }
        Update: {
          channels?: Json | null
          contract_end_date?: string
          employee_id?: string
          error_message?: string | null
          id?: string
          recipients?: Json | null
          reminder_type?: string
          sent_at?: string
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contract_reminders_log_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      disciplinary_actions: {
        Row: {
          basis: string
          created_at: string
          document_url: string | null
          id: string
          issue_date: string
          period_month: string
          status: string
          user_id: string
          violation_count_at_issuance: number
          violation_id: string | null
          warning_type: string
        }
        ComputedFields: never
        Insert: {
          basis?: string
          created_at?: string
          document_url?: string | null
          id?: string
          issue_date?: string
          period_month: string
          status?: string
          user_id: string
          violation_count_at_issuance: number
          violation_id?: string | null
          warning_type: string
        }
        Update: {
          basis?: string
          created_at?: string
          document_url?: string | null
          id?: string
          issue_date?: string
          period_month?: string
          status?: string
          user_id?: string
          violation_count_at_issuance?: number
          violation_id?: string | null
          warning_type?: string
        }
        Relationships: []
      }
      employee_coaching: {
        Row: {
          attachment_url: string | null
          coaching_date: string
          coaching_notes: string | null
          coaching_type: string | null
          created_at: string
          current_warning_level: string | null
          follow_up: string | null
          hr_pic: string
          id: string
          related_lock_id: string | null
          status: string
          updated_at: string
          user_id: string
          violation_count: number | null
        }
        ComputedFields: never
        Insert: {
          attachment_url?: string | null
          coaching_date?: string
          coaching_notes?: string | null
          coaching_type?: string | null
          created_at?: string
          current_warning_level?: string | null
          follow_up?: string | null
          hr_pic: string
          id?: string
          related_lock_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
          violation_count?: number | null
        }
        Update: {
          attachment_url?: string | null
          coaching_date?: string
          coaching_notes?: string | null
          coaching_type?: string | null
          created_at?: string
          current_warning_level?: string | null
          follow_up?: string | null
          hr_pic?: string
          id?: string
          related_lock_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          violation_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_coaching_related_lock_fkey"
            columns: ["related_lock_id"]
            isOneToOne: false
            referencedRelation: "account_locks"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_documents: {
        Row: {
          category: string
          created_at: string
          expiry_date: string | null
          file_path: string
          file_size: number | null
          id: string
          issued_date: string | null
          mime_type: string | null
          notes: string | null
          title: string
          updated_at: string
          uploaded_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          expiry_date?: string | null
          file_path: string
          file_size?: number | null
          id?: string
          issued_date?: string | null
          mime_type?: string | null
          notes?: string | null
          title: string
          updated_at?: string
          uploaded_by?: string | null
          user_id: string
        }
        Update: {
          category?: string
          created_at?: string
          expiry_date?: string | null
          file_path?: string
          file_size?: number | null
          id?: string
          issued_date?: string | null
          mime_type?: string | null
          notes?: string | null
          title?: string
          updated_at?: string
          uploaded_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_documents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_loans: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          loan_type: string
          monthly_installment: number
          paid_installments: number
          remaining_amount: number
          start_date: string
          status: string
          total_amount: number
          total_installments: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          loan_type?: string
          monthly_installment?: number
          paid_installments?: number
          remaining_amount?: number
          start_date?: string
          status?: string
          total_amount?: number
          total_installments?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          loan_type?: string
          monthly_installment?: number
          paid_installments?: number
          remaining_amount?: number
          start_date?: string
          status?: string
          total_amount?: number
          total_installments?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      employee_trainings: {
        Row: {
          certificate_url: string | null
          created_at: string
          created_by: string | null
          employee_id: string
          end_date: string | null
          expiry_date: string | null
          id: string
          notes: string | null
          score: number | null
          start_date: string | null
          status: string
          training_id: string | null
          training_name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          certificate_url?: string | null
          created_at?: string
          created_by?: string | null
          employee_id: string
          end_date?: string | null
          expiry_date?: string | null
          id?: string
          notes?: string | null
          score?: number | null
          start_date?: string | null
          status?: string
          training_id?: string | null
          training_name: string
          updated_at?: string
        }
        Update: {
          certificate_url?: string | null
          created_at?: string
          created_by?: string | null
          employee_id?: string
          end_date?: string | null
          expiry_date?: string | null
          id?: string
          notes?: string | null
          score?: number | null
          start_date?: string | null
          status?: string
          training_id?: string | null
          training_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_trainings_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_trainings_training_id_fkey"
            columns: ["training_id"]
            isOneToOne: false
            referencedRelation: "training_programs"
            referencedColumns: ["id"]
          },
        ]
      }
      exit_interviews: {
        Row: {
          created_at: string
          employee_id: string
          id: string
          interview_date: string
          interviewer: string | null
          reason: string | null
          reason_detail: string | null
          satisfaction: Json | null
          suggestions: string | null
          updated_at: string
          would_recommend: boolean | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          id?: string
          interview_date?: string
          interviewer?: string | null
          reason?: string | null
          reason_detail?: string | null
          satisfaction?: Json | null
          suggestions?: string | null
          updated_at?: string
          would_recommend?: boolean | null
        }
        Update: {
          created_at?: string
          employee_id?: string
          id?: string
          interview_date?: string
          interviewer?: string | null
          reason?: string | null
          reason_detail?: string | null
          satisfaction?: Json | null
          suggestions?: string | null
          updated_at?: string
          would_recommend?: boolean | null
        }
        Relationships: []
      }
      final_settlements: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          loan_payoff: number
          net_amount: number
          notes: string | null
          paid_at: string | null
          period_month: number
          period_year: number
          pesangon_amount: number
          pph21_final_pesangon: number
          remaining_leave_days: number
          resign_date: string | null
          severance_detail: Json
          severance_reason: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          loan_payoff?: number
          net_amount?: number
          notes?: string | null
          paid_at?: string | null
          period_month: number
          period_year: number
          pesangon_amount?: number
          pph21_final_pesangon?: number
          remaining_leave_days?: number
          resign_date?: string | null
          severance_detail?: Json
          severance_reason?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          loan_payoff?: number
          net_amount?: number
          notes?: string | null
          paid_at?: string | null
          period_month?: number
          period_year?: number
          pesangon_amount?: number
          pph21_final_pesangon?: number
          remaining_leave_days?: number
          resign_date?: string | null
          severance_detail?: Json
          severance_reason?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      fine_objections: {
        Row: {
          amount: number
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_notes: string | null
          event_date: string
          event_type: string
          id: string
          payroll_id: string
          reason: string
          refund_period_id: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_notes?: string | null
          event_date: string
          event_type: string
          id?: string
          payroll_id: string
          reason: string
          refund_period_id?: string | null
          status?: string
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_notes?: string | null
          event_date?: string
          event_type?: string
          id?: string
          payroll_id?: string
          reason?: string
          refund_period_id?: string | null
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      geocoding_cache: {
        Row: {
          address: string
          created_at: string
          hit_count: number
          id: string
          last_used_at: string
          lat_rounded: number
          lng_rounded: number
        }
        ComputedFields: never
        Insert: {
          address: string
          created_at?: string
          hit_count?: number
          id?: string
          last_used_at?: string
          lat_rounded: number
          lng_rounded: number
        }
        Update: {
          address?: string
          created_at?: string
          hit_count?: number
          id?: string
          last_used_at?: string
          lat_rounded?: number
          lng_rounded?: number
        }
        Relationships: []
      }
      handover_checklists: {
        Row: {
          created_at: string
          employee_id: string
          id: string
          items: NonNullable<Json>
          notes: string | null
          status: string
          updated_at: string
          verified_at: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          id?: string
          items?: NonNullable<Json>
          notes?: string | null
          status?: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          created_at?: string
          employee_id?: string
          id?: string
          items?: NonNullable<Json>
          notes?: string | null
          status?: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: []
      }
      kpi_grade_settings: {
        Row: {
          bonus_percent: number
          created_at: string
          grade: string
          id: string
          min_score: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bonus_percent?: number
          created_at?: string
          grade: string
          id?: string
          min_score: number
          updated_at?: string
        }
        Update: {
          bonus_percent?: number
          created_at?: string
          grade?: string
          id?: string
          min_score?: number
          updated_at?: string
        }
        Relationships: []
      }
      kpi_indicators: {
        Row: {
          created_at: string
          created_by: string | null
          custom_expr: string | null
          custom_vars: Json | null
          description: string | null
          formula_type: string
          id: string
          name: string
          sort_order: number | null
          target: string
          thresholds: Json | null
          unit: string
          updated_at: string
          user_id: string | null
          weight: number
          year: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          custom_expr?: string | null
          custom_vars?: Json | null
          description?: string | null
          formula_type?: string
          id?: string
          name: string
          sort_order?: number | null
          target?: string
          thresholds?: Json | null
          unit?: string
          updated_at?: string
          user_id?: string | null
          weight?: number
          year: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          custom_expr?: string | null
          custom_vars?: Json | null
          description?: string | null
          formula_type?: string
          id?: string
          name?: string
          sort_order?: number | null
          target?: string
          thresholds?: Json | null
          unit?: string
          updated_at?: string
          user_id?: string | null
          weight?: number
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "kpi_indicators_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kpi_indicators_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      kpi_monthly_attachments: {
        Row: {
          created_at: string
          file_name: string
          file_path: string
          file_size: number
          id: string
          mime_type: string
          month: number
          uploaded_by: string
          user_id: string
          year: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name: string
          file_path: string
          file_size?: number
          id?: string
          mime_type?: string
          month: number
          uploaded_by: string
          user_id: string
          year: number
        }
        Update: {
          created_at?: string
          file_name?: string
          file_path?: string
          file_size?: number
          id?: string
          mime_type?: string
          month?: number
          uploaded_by?: string
          user_id?: string
          year?: number
        }
        Relationships: []
      }
      kpi_realizations: {
        Row: {
          created_at: string
          custom_values: Json | null
          id: string
          indicator_id: string | null
          month: number
          notes: string | null
          updated_at: string
          user_id: string | null
          value: number | null
          year: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          custom_values?: Json | null
          id?: string
          indicator_id?: string | null
          month: number
          notes?: string | null
          updated_at?: string
          user_id?: string | null
          value?: number | null
          year: number
        }
        Update: {
          created_at?: string
          custom_values?: Json | null
          id?: string
          indicator_id?: string | null
          month?: number
          notes?: string | null
          updated_at?: string
          user_id?: string | null
          value?: number | null
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "kpi_realizations_indicator_id_fkey"
            columns: ["indicator_id"]
            isOneToOne: false
            referencedRelation: "kpi_indicators"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kpi_realizations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      late_reasons: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          attachment_url: string | null
          attendance_id: string
          created_at: string
          description: string | null
          id: string
          reason: string
          rejection_reason: string | null
          status: string
          submitted_at: string
          user_id: string
          category: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          attachment_url?: string | null
          attendance_id: string
          created_at?: string
          description?: string | null
          id?: string
          reason: string
          rejection_reason?: string | null
          status?: string
          submitted_at?: string
          user_id: string
          category?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          attachment_url?: string | null
          attendance_id?: string
          created_at?: string
          description?: string | null
          id?: string
          reason?: string
          rejection_reason?: string | null
          status?: string
          submitted_at?: string
          user_id?: string
          category?: string
        }
        Relationships: [
          {
            foreignKeyName: "late_reasons_attendance_id_fkey"
            columns: ["attendance_id"]
            isOneToOne: false
            referencedRelation: "attendance"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_balances: {
        Row: {
          adjustment: number
          created_at: string
          expired: boolean
          expired_remaining: number | null
          id: string
          quota: number
          updated_at: string
          used: number
          user_id: string
          year: number
        }
        ComputedFields: never
        Insert: {
          adjustment?: number
          created_at?: string
          expired?: boolean
          expired_remaining?: number | null
          id?: string
          quota?: number
          updated_at?: string
          used?: number
          user_id: string
          year: number
        }
        Update: {
          adjustment?: number
          created_at?: string
          expired?: boolean
          expired_remaining?: number | null
          id?: string
          quota?: number
          updated_at?: string
          used?: number
          user_id?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "leave_balances_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_deferrals: {
        Row: {
          created_at: string
          created_by: string
          days: number
          from_year: number
          id: string
          memo_path: string
          reason: string
          to_year: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          days: number
          from_year: number
          id?: string
          memo_path: string
          reason: string
          to_year: number
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          days?: number
          from_year?: number
          id?: string
          memo_path?: string
          reason?: string
          to_year?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_deferrals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_request_allocations: {
        Row: {
          created_at: string
          days: number
          id: string
          leave_request_id: string
          user_id: string
          year: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          days: number
          id?: string
          leave_request_id: string
          user_id: string
          year: number
        }
        Update: {
          created_at?: string
          days?: number
          id?: string
          leave_request_id?: string
          user_id?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "leave_request_allocations_leave_request_id_fkey"
            columns: ["leave_request_id"]
            isOneToOne: false
            referencedRelation: "leave_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_requests: {
        Row: {
          approval_notes: string | null
          approved_at: string | null
          approved_by: string | null
          attachment_url: string | null
          created_at: string
          delegated_to: string | null
          delegation_notes: string | null
          end_date: string
          id: string
          leave_type: Database["public"]["Enums"]["leave_type"]
          long_leave_entitlement_id: string | null
          long_sick: boolean
          long_sick_marked_at: string | null
          long_sick_marked_by: string | null
          maternity_parent_id: string | null
          reason: string
          rejection_reason: string | null
          sick_letter: string | null
          sick_letter_due: string | null
          special_leave_extension_days: number
          special_leave_type_id: string | null
          start_date: string
          status: Database["public"]["Enums"]["leave_status"]
          total_days: number
          unpaid_days: number
          unpaid_hours: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approval_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          attachment_url?: string | null
          created_at?: string
          delegated_to?: string | null
          delegation_notes?: string | null
          end_date: string
          id?: string
          leave_type: Database["public"]["Enums"]["leave_type"]
          long_leave_entitlement_id?: string | null
          long_sick?: boolean
          long_sick_marked_at?: string | null
          long_sick_marked_by?: string | null
          maternity_parent_id?: string | null
          reason: string
          rejection_reason?: string | null
          sick_letter?: string | null
          sick_letter_due?: string | null
          special_leave_extension_days?: number
          special_leave_type_id?: string | null
          start_date: string
          status?: Database["public"]["Enums"]["leave_status"]
          total_days: number
          unpaid_days?: number
          unpaid_hours?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          approval_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          attachment_url?: string | null
          created_at?: string
          delegated_to?: string | null
          delegation_notes?: string | null
          end_date?: string
          id?: string
          leave_type?: Database["public"]["Enums"]["leave_type"]
          long_leave_entitlement_id?: string | null
          long_sick?: boolean
          long_sick_marked_at?: string | null
          long_sick_marked_by?: string | null
          maternity_parent_id?: string | null
          reason?: string
          rejection_reason?: string | null
          sick_letter?: string | null
          sick_letter_due?: string | null
          special_leave_extension_days?: number
          special_leave_type_id?: string | null
          start_date?: string
          status?: Database["public"]["Enums"]["leave_status"]
          total_days?: number
          unpaid_days?: number
          unpaid_hours?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_special_leave_type_id_fkey"
            columns: ["special_leave_type_id"]
            isOneToOne: false
            referencedRelation: "special_leave_types"
            referencedColumns: ["id"]
          },
        ]
      }
      loan_installments: {
        Row: {
          amount: number
          created_at: string
          id: string
          installment_number: number
          loan_id: string
          notes: string | null
          payment_date: string | null
          payroll_period_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          id?: string
          installment_number: number
          loan_id: string
          notes?: string | null
          payment_date?: string | null
          payroll_period_id?: string | null
          status?: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          installment_number?: number
          loan_id?: string
          notes?: string | null
          payment_date?: string | null
          payroll_period_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "loan_installments_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "employee_loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_installments_payroll_period_id_fkey"
            columns: ["payroll_period_id"]
            isOneToOne: false
            referencedRelation: "payroll_periods"
            referencedColumns: ["id"]
          },
        ]
      }
      long_leave_entitlements: {
        Row: {
          annual_leave_forfeited_year: number | null
          created_at: string
          cycle_no: number
          days_total: number
          days_used: number
          deferred_reason: string | null
          eligible_date: string
          expires_date: string
          id: string
          status: string
          status_note: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          annual_leave_forfeited_year?: number | null
          created_at?: string
          cycle_no: number
          days_total: number
          days_used?: number
          deferred_reason?: string | null
          eligible_date: string
          expires_date: string
          id?: string
          status?: string
          status_note?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          annual_leave_forfeited_year?: number | null
          created_at?: string
          cycle_no?: number
          days_total?: number
          days_used?: number
          deferred_reason?: string | null
          eligible_date?: string
          expires_date?: string
          id?: string
          status?: string
          status_note?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "long_leave_entitlements_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      long_leave_forfeitures: {
        Row: {
          created_at: string
          days: number
          entitlement_id: string
          id: string
          leave_request_id: string
          user_id: string
          year: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          days: number
          entitlement_id: string
          id?: string
          leave_request_id: string
          user_id: string
          year: number
        }
        Update: {
          created_at?: string
          days?: number
          entitlement_id?: string
          id?: string
          leave_request_id?: string
          user_id?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "long_leave_forfeitures_entitlement_id_fkey"
            columns: ["entitlement_id"]
            isOneToOne: false
            referencedRelation: "long_leave_entitlements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "long_leave_forfeitures_leave_request_id_fkey"
            columns: ["leave_request_id"]
            isOneToOne: false
            referencedRelation: "leave_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "long_leave_forfeitures_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_last_seen: {
        Row: {
          last_seen_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          last_seen_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          last_seen_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      overtime_requests: {
        Row: {
          approval_notes: string | null
          approved_at: string | null
          approved_by: string | null
          created_at: string
          hours: number
          id: string
          overtime_date: string
          reason: string
          rejection_reason: string | null
          special_compensation: boolean
          special_compensation_note: string | null
          status: Database["public"]["Enums"]["leave_status"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approval_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          hours: number
          id?: string
          overtime_date: string
          reason: string
          rejection_reason?: string | null
          special_compensation?: boolean
          special_compensation_note?: string | null
          status?: Database["public"]["Enums"]["leave_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          approval_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          hours?: number
          id?: string
          overtime_date?: string
          reason?: string
          rejection_reason?: string | null
          special_compensation?: boolean
          special_compensation_note?: string | null
          status?: Database["public"]["Enums"]["leave_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      payroll: {
        Row: {
          allowance: number
          basic_salary: number
          bonus_lainnya: number
          bonus_tahunan: number
          bpjs_jht_employer: number
          bpjs_jkk_employer: number
          bpjs_jkm_employer: number
          bpjs_jp_employer: number
          bpjs_kes_employer: number
          bpjs_kesehatan: number
          bpjs_ketenagakerjaan: number
          bruto_basis: string
          bruto_income: number
          created_at: string
          cuti_melahirkan_detail: Json
          deduction_notes: string | null
          denda_disiplin: number
          denda_disiplin_detail: Json
          hari_cuti_melahirkan_75: number
          hari_izin_tanpa_upah: number
          hari_koreksi_mangkir: number
          hari_mangkir: number
          hari_sakit_berkepanjangan: number
          id: string
          insentif_kinerja: number
          insentif_penjualan: number
          jam_izin_tanpa_upah: number
          kompensasi_pkwt: number
          koreksi_mangkir: number
          koreksi_mangkir_periode: string | null
          loan_deduction: number
          netto_income: number
          other_deduction: number
          overtime_hours: number
          overtime_total: number
          pengembalian_denda: number
          pengembalian_employee: number
          period_id: string
          pkp: number
          potongan_cuti_melahirkan: number
          potongan_izin_tanpa_upah: number
          potongan_mangkir: number
          potongan_sakit_berkepanjangan: number
          pph21_mode: string
          pph21_monthly: number
          pph21_ter_rate: number | null
          ptkp_status: string
          ptkp_value: number
          sakit_berkepanjangan_detail: Json
          take_home_pay: number
          thr: number
          tunjangan_jabatan: number
          tunjangan_kehadiran_tetap: number
          tunjangan_kesehatan: number
          tunjangan_komunikasi: number
          tunjangan_operasional: number
          tunjangan_perjalanan_dinas: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          allowance?: number
          basic_salary?: number
          bonus_lainnya?: number
          bonus_tahunan?: number
          bpjs_jht_employer?: number
          bpjs_jkk_employer?: number
          bpjs_jkm_employer?: number
          bpjs_jp_employer?: number
          bpjs_kes_employer?: number
          bpjs_kesehatan?: number
          bpjs_ketenagakerjaan?: number
          bruto_basis?: string
          bruto_income?: number
          created_at?: string
          cuti_melahirkan_detail?: Json
          deduction_notes?: string | null
          denda_disiplin?: number
          denda_disiplin_detail?: Json
          hari_cuti_melahirkan_75?: number
          hari_izin_tanpa_upah?: number
          hari_koreksi_mangkir?: number
          hari_mangkir?: number
          hari_sakit_berkepanjangan?: number
          id?: string
          insentif_kinerja?: number
          insentif_penjualan?: number
          jam_izin_tanpa_upah?: number
          kompensasi_pkwt?: number
          koreksi_mangkir?: number
          koreksi_mangkir_periode?: string | null
          loan_deduction?: number
          netto_income?: number
          other_deduction?: number
          overtime_hours?: number
          overtime_total?: number
          pengembalian_denda?: number
          pengembalian_employee?: number
          period_id: string
          pkp?: number
          potongan_cuti_melahirkan?: number
          potongan_izin_tanpa_upah?: number
          potongan_mangkir?: number
          potongan_sakit_berkepanjangan?: number
          pph21_mode?: string
          pph21_monthly?: number
          pph21_ter_rate?: number | null
          ptkp_status?: string
          ptkp_value?: number
          sakit_berkepanjangan_detail?: Json
          take_home_pay?: number
          thr?: number
          tunjangan_jabatan?: number
          tunjangan_kehadiran_tetap?: number
          tunjangan_kesehatan?: number
          tunjangan_komunikasi?: number
          tunjangan_operasional?: number
          tunjangan_perjalanan_dinas?: number
          user_id: string
        }
        Update: {
          allowance?: number
          basic_salary?: number
          bonus_lainnya?: number
          bonus_tahunan?: number
          bpjs_jht_employer?: number
          bpjs_jkk_employer?: number
          bpjs_jkm_employer?: number
          bpjs_jp_employer?: number
          bpjs_kes_employer?: number
          bpjs_kesehatan?: number
          bpjs_ketenagakerjaan?: number
          bruto_basis?: string
          bruto_income?: number
          created_at?: string
          cuti_melahirkan_detail?: Json
          deduction_notes?: string | null
          denda_disiplin?: number
          denda_disiplin_detail?: Json
          hari_cuti_melahirkan_75?: number
          hari_izin_tanpa_upah?: number
          hari_koreksi_mangkir?: number
          hari_mangkir?: number
          hari_sakit_berkepanjangan?: number
          id?: string
          insentif_kinerja?: number
          insentif_penjualan?: number
          jam_izin_tanpa_upah?: number
          kompensasi_pkwt?: number
          koreksi_mangkir?: number
          koreksi_mangkir_periode?: string | null
          loan_deduction?: number
          netto_income?: number
          other_deduction?: number
          overtime_hours?: number
          overtime_total?: number
          pengembalian_denda?: number
          pengembalian_employee?: number
          period_id?: string
          pkp?: number
          potongan_cuti_melahirkan?: number
          potongan_izin_tanpa_upah?: number
          potongan_mangkir?: number
          potongan_sakit_berkepanjangan?: number
          pph21_mode?: string
          pph21_monthly?: number
          pph21_ter_rate?: number | null
          ptkp_status?: string
          ptkp_value?: number
          sakit_berkepanjangan_detail?: Json
          take_home_pay?: number
          thr?: number
          tunjangan_jabatan?: number
          tunjangan_kehadiran_tetap?: number
          tunjangan_kesehatan?: number
          tunjangan_komunikasi?: number
          tunjangan_operasional?: number
          tunjangan_perjalanan_dinas?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payroll_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "payroll_periods"
            referencedColumns: ["id"]
          },
        ]
      }
      payroll_audit_logs: {
        Row: {
          action_type: string
          affected_user_id: string | null
          after_data: Json | null
          before_data: Json | null
          created_at: string
          id: string
          performed_by: string
          period_id: string
          period_month: number
          period_year: number
          reason: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          affected_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          id?: string
          performed_by: string
          period_id: string
          period_month: number
          period_year: number
          reason: string
        }
        Update: {
          action_type?: string
          affected_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          id?: string
          performed_by?: string
          period_id?: string
          period_month?: number
          period_year?: number
          reason?: string
        }
        Relationships: []
      }
      payroll_overrides: {
        Row: {
          bonus_lainnya: number
          bonus_tahunan: number
          created_at: string
          deduction_notes: string | null
          id: string
          insentif_kinerja: number
          insentif_penjualan: number
          kompensasi_pkwt: number
          loan_deduction: number
          other_deduction: number
          overtime_override: number
          pengembalian_employee: number
          period_month: number
          period_year: number
          thr: number
          tunjangan_kehadiran: number
          tunjangan_kesehatan: number
          tunjangan_komunikasi: number
          tunjangan_perjalanan_dinas: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          bonus_lainnya?: number
          bonus_tahunan?: number
          created_at?: string
          deduction_notes?: string | null
          id?: string
          insentif_kinerja?: number
          insentif_penjualan?: number
          kompensasi_pkwt?: number
          loan_deduction?: number
          other_deduction?: number
          overtime_override?: number
          pengembalian_employee?: number
          period_month: number
          period_year: number
          thr?: number
          tunjangan_kehadiran?: number
          tunjangan_kesehatan?: number
          tunjangan_komunikasi?: number
          tunjangan_perjalanan_dinas?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          bonus_lainnya?: number
          bonus_tahunan?: number
          created_at?: string
          deduction_notes?: string | null
          id?: string
          insentif_kinerja?: number
          insentif_penjualan?: number
          kompensasi_pkwt?: number
          loan_deduction?: number
          other_deduction?: number
          overtime_override?: number
          pengembalian_employee?: number
          period_month?: number
          period_year?: number
          thr?: number
          tunjangan_kehadiran?: number
          tunjangan_kesehatan?: number
          tunjangan_komunikasi?: number
          tunjangan_perjalanan_dinas?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      payroll_periods: {
        Row: {
          created_at: string
          id: string
          month: number
          status: string
          year: number
          finalized_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          month: number
          status?: string
          year: number
          finalized_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          month?: number
          status?: string
          year?: number
          finalized_at?: string | null
        }
        Relationships: []
      }
      pkwt_compensations: {
        Row: {
          amount: number
          contract_end_date: string
          contract_history_id: string | null
          contract_number: string | null
          contract_start_date: string
          created_at: string
          created_by: string | null
          employee_id: string
          id: string
          monthly_wage: number
          months: number
          multiplier: number
          period_month: number
          period_year: number
          reason: string
          recommended_amount: number
          source: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          contract_end_date: string
          contract_history_id?: string | null
          contract_number?: string | null
          contract_start_date: string
          created_at?: string
          created_by?: string | null
          employee_id: string
          id?: string
          monthly_wage: number
          months: number
          multiplier: number
          period_month: number
          period_year: number
          reason?: string
          recommended_amount: number
          source: string
          updated_at?: string
        }
        Update: {
          amount?: number
          contract_end_date?: string
          contract_history_id?: string | null
          contract_number?: string | null
          contract_start_date?: string
          created_at?: string
          created_by?: string | null
          employee_id?: string
          id?: string
          monthly_wage?: number
          months?: number
          multiplier?: number
          period_month?: number
          period_year?: number
          reason?: string
          recommended_amount?: number
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pkwt_compensations_contract_history_id_fkey"
            columns: ["contract_history_id"]
            isOneToOne: false
            referencedRelation: "contract_history"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pkwt_compensations_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      policy_parameter_definitions: {
        Row: {
          allowed_values: Json | null
          created_at: string
          display_order: number
          group_key: string
          is_public: boolean
          key: string
          max_value: number | null
          min_value: number | null
          required_from: string | null
          value_kind: string
        }
        ComputedFields: never
        Insert: {
          allowed_values?: Json | null
          created_at?: string
          display_order?: number
          group_key: string
          is_public?: boolean
          key: string
          max_value?: number | null
          min_value?: number | null
          required_from?: string | null
          value_kind: string
        }
        Update: {
          allowed_values?: Json | null
          created_at?: string
          display_order?: number
          group_key?: string
          is_public?: boolean
          key?: string
          max_value?: number | null
          min_value?: number | null
          required_from?: string | null
          value_kind?: string
        }
        Relationships: []
      }
      policy_parameters: {
        Row: {
          created_at: string
          effective_from: string
          effective_until: string | null
          id: string
          key: string
          note: string
          updated_at: string
          updated_by: string | null
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          effective_from: string
          effective_until?: string | null
          id?: string
          key: string
          note?: string
          updated_at?: string
          updated_by?: string | null
          value: NonNullable<Json>
        }
        Update: {
          created_at?: string
          effective_from?: string
          effective_until?: string | null
          id?: string
          key?: string
          note?: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "policy_parameters_key_fkey"
            columns: ["key"]
            isOneToOne: false
            referencedRelation: "policy_parameter_definitions"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "policy_parameters_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pph21_resign_reconciliations: {
        Row: {
          approved_by: string | null
          biaya_jabatan: number
          bpa1_number: string | null
          bruto: number
          created_at: string
          created_by: string | null
          id: string
          iuran_pegawai: number
          last_tax_month: number
          months_worked: number
          neto: number
          notes: string | null
          pkp: number
          pph_bulan_terakhir_tersimpan: number
          pph_dipotong_sebelumnya: number
          pph_masa_terakhir_seharusnya: number
          pph_terutang: number
          ptkp_status: string
          ptkp_value: number
          refund_paid_at: string | null
          refund_reference: string | null
          resign_date: string
          spt_pembetulan_note: string | null
          status: string
          tax_year: number
          total_pengembalian: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          biaya_jabatan: number
          bpa1_number?: string | null
          bruto: number
          created_at?: string
          created_by?: string | null
          id?: string
          iuran_pegawai: number
          last_tax_month: number
          months_worked: number
          neto: number
          notes?: string | null
          pkp: number
          pph_bulan_terakhir_tersimpan: number
          pph_dipotong_sebelumnya: number
          pph_masa_terakhir_seharusnya: number
          pph_terutang: number
          ptkp_status: string
          ptkp_value: number
          refund_paid_at?: string | null
          refund_reference?: string | null
          resign_date: string
          spt_pembetulan_note?: string | null
          status?: string
          tax_year: number
          total_pengembalian: number
          updated_at?: string
          user_id: string
        }
        Update: {
          approved_by?: string | null
          biaya_jabatan?: number
          bpa1_number?: string | null
          bruto?: number
          created_at?: string
          created_by?: string | null
          id?: string
          iuran_pegawai?: number
          last_tax_month?: number
          months_worked?: number
          neto?: number
          notes?: string | null
          pkp?: number
          pph_bulan_terakhir_tersimpan?: number
          pph_dipotong_sebelumnya?: number
          pph_masa_terakhir_seharusnya?: number
          pph_terutang?: number
          ptkp_status?: string
          ptkp_value?: number
          refund_paid_at?: string | null
          refund_reference?: string | null
          resign_date?: string
          spt_pembetulan_note?: string | null
          status?: string
          tax_year?: number
          total_pengembalian?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pph21_resign_reconciliations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pph21_ter_rates: {
        Row: {
          bruto_max: number
          bruto_min: number
          created_at: string
          id: string
          kategori_ptkp: string
          tarif_efektif: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bruto_max?: number
          bruto_min?: number
          created_at?: string
          id?: string
          kategori_ptkp: string
          tarif_efektif?: number
          updated_at?: string
        }
        Update: {
          bruto_max?: number
          bruto_min?: number
          created_at?: string
          id?: string
          kategori_ptkp?: string
          tarif_efektif?: number
          updated_at?: string
        }
        Relationships: []
      }
      profile_wage_changes: {
        Row: {
          changed_at: string
          changed_by: string | null
          employee_id: string
          field: string
          id: string
          new_value: number | null
          old_value: number | null
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          employee_id: string
          field: string
          id?: string
          new_value?: number | null
          old_value?: number | null
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          employee_id?: string
          field?: string
          id?: string
          new_value?: number | null
          old_value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "profile_wage_changes_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      position_history: {
        Row: {
          changed_by: string | null
          created_at: string
          effective_from: string
          id: string
          jabatan: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          effective_from: string
          id?: string
          jabatan?: string | null
          user_id: string
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          effective_from?: string
          id?: string
          jabatan?: string | null
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          account_status: string
          address: string | null
          annual_leave_quota: number | null
          bank_account_number: string | null
          bank_name: string | null
          basic_salary: number | null
          bpjs_kesehatan_enabled: boolean
          bpjs_ketenagakerjaan_enabled: boolean
          contract_end_date: string | null
          contract_number: string | null
          contract_start_date: string | null
          contract_type: string
          created_at: string
          departemen: string
          email: string
          employment_relation: string
          fcm_token: string | null
          full_name: string
          gender: string | null
          id: string
          jabatan: string
          jabatan_effective_from: string | null
          join_date: string
          nik: string
          notes: string | null
          npwp: string | null
          phone: string | null
          photo_url: string | null
          probation_end_date: string | null
          ptkp_status: string | null
          remaining_leave: number | null
          reports_to: string | null
          resign_date: string | null
          resign_notes: string | null
          status: string | null
          tunjangan_jabatan: number | null
          tunjangan_kehadiran_tetap: number
          tunjangan_komunikasi: number | null
          tunjangan_operasional: number | null
          updated_at: string
          wage_grade: string | null
          work_type: string
        }
        ComputedFields: never
        Insert: {
          account_status?: string
          address?: string | null
          annual_leave_quota?: number | null
          bank_account_number?: string | null
          bank_name?: string | null
          basic_salary?: number | null
          bpjs_kesehatan_enabled?: boolean
          bpjs_ketenagakerjaan_enabled?: boolean
          contract_end_date?: string | null
          contract_number?: string | null
          contract_start_date?: string | null
          contract_type?: string
          created_at?: string
          departemen: string
          email: string
          employment_relation?: string
          fcm_token?: string | null
          full_name: string
          gender?: string | null
          id: string
          jabatan: string
          jabatan_effective_from: string | null
          join_date?: string
          nik: string
          notes?: string | null
          npwp?: string | null
          phone?: string | null
          photo_url?: string | null
          probation_end_date?: string | null
          ptkp_status?: string | null
          remaining_leave?: number | null
          reports_to?: string | null
          resign_date?: string | null
          resign_notes?: string | null
          status?: string | null
          tunjangan_jabatan?: number | null
          tunjangan_kehadiran_tetap?: number
          tunjangan_komunikasi?: number | null
          tunjangan_operasional?: number | null
          updated_at?: string
          wage_grade?: string | null
          work_type?: string
        }
        Update: {
          account_status?: string
          address?: string | null
          annual_leave_quota?: number | null
          bank_account_number?: string | null
          bank_name?: string | null
          basic_salary?: number | null
          bpjs_kesehatan_enabled?: boolean
          bpjs_ketenagakerjaan_enabled?: boolean
          contract_end_date?: string | null
          contract_number?: string | null
          contract_start_date?: string | null
          contract_type?: string
          created_at?: string
          departemen?: string
          email?: string
          employment_relation?: string
          fcm_token?: string | null
          full_name?: string
          gender?: string | null
          id?: string
          jabatan?: string
          jabatan_effective_from?: string | null
          join_date?: string
          nik?: string
          notes?: string | null
          npwp?: string | null
          phone?: string | null
          photo_url?: string | null
          probation_end_date?: string | null
          ptkp_status?: string | null
          remaining_leave?: number | null
          reports_to?: string | null
          resign_date?: string | null
          resign_notes?: string | null
          status?: string | null
          tunjangan_jabatan?: number | null
          tunjangan_kehadiran_tetap?: number
          tunjangan_komunikasi?: number | null
          tunjangan_operasional?: number | null
          updated_at?: string
          wage_grade?: string | null
          work_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_reports_to_fkey"
            columns: ["reports_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      salary_change_history: {
        Row: {
          changed_by: string
          changed_fields: string[]
          created_at: string
          effective_date: string
          id: string
          new_values: NonNullable<Json>
          old_values: NonNullable<Json>
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          changed_by: string
          changed_fields?: string[]
          created_at?: string
          effective_date?: string
          id?: string
          new_values?: NonNullable<Json>
          old_values?: NonNullable<Json>
          reason: string
          user_id: string
        }
        Update: {
          changed_by?: string
          changed_fields?: string[]
          created_at?: string
          effective_date?: string
          id?: string
          new_values?: NonNullable<Json>
          old_values?: NonNullable<Json>
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      special_leave_types: {
        Row: {
          code: string
          created_at: string
          default_duration_days: number
          display_order: number
          id: string
          is_active: boolean
          manual_duration: boolean
          max_extension_days: number
          name: string
          requires_document: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          default_duration_days: number
          display_order?: number
          id?: string
          is_active?: boolean
          manual_duration?: boolean
          max_extension_days?: number
          name: string
          requires_document?: boolean
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          default_duration_days?: number
          display_order?: number
          id?: string
          is_active?: boolean
          manual_duration?: boolean
          max_extension_days?: number
          name?: string
          requires_document?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      system_settings: {
        Row: {
          created_at: string
          description: string | null
          id: string
          key: string
          updated_at: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          key: string
          updated_at?: string
          value: NonNullable<Json>
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          key?: string
          updated_at?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      training_programs: {
        Row: {
          category: string | null
          cost: number | null
          created_at: string
          created_by: string | null
          description: string | null
          duration_hours: number | null
          id: string
          is_active: boolean
          name: string
          provider: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          cost?: number | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          duration_hours?: number | null
          id?: string
          is_active?: boolean
          name: string
          provider?: string | null
          updated_at?: string
        }
        Update: {
          category?: string | null
          cost?: number | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          duration_hours?: number | null
          id?: string
          is_active?: boolean
          name?: string
          provider?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      vehicle_attendance_block_activation: {
        Row: {
          enabled_from: string
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          enabled_from?: string
          singleton?: boolean
        }
        Update: {
          enabled_from?: string
          singleton?: boolean
        }
        Relationships: []
      }
      vehicle_attendance_block_history: {
        Row: {
          blocked_date: string
          booking_id: string
          end_date: string
          id: string
          recorded_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          blocked_date: string
          booking_id: string
          end_date: string
          id?: string
          recorded_at?: string
          user_id: string
        }
        Update: {
          blocked_date?: string
          booking_id?: string
          end_date?: string
          id?: string
          recorded_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_attendance_block_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_blocks: {
        Row: {
          created_at: string
          created_by: string
          end_date: string
          id: string
          reason: string
          start_date: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          end_date: string
          id?: string
          reason: string
          start_date: string
          vehicle_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          end_date?: string
          id?: string
          reason?: string
          start_date?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_blocks_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_bookings: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          block_waive_reason: string | null
          block_waived_at: string | null
          block_waived_by: string | null
          confirm_notes: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          end_date: string
          end_time: string
          flags: string[]
          fuel_end: number | null
          fuel_start: number | null
          id: string
          km_end: number | null
          km_start: number | null
          notes: string | null
          passengers: number
          pickup_at: string | null
          pickup_lat: number | null
          pickup_lng: number | null
          purpose: string
          reject_reason: string | null
          return_at: string | null
          return_lat: number | null
          return_lng: number | null
          return_notes: string | null
          start_date: string
          start_time: string
          status: string
          updated_at: string
          user_id: string
          vehicle_id: string
          record_vehicle_block_days: undefined | null
        }
        ComputedFields: "record_vehicle_block_days"
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          block_waive_reason?: string | null
          block_waived_at?: string | null
          block_waived_by?: string | null
          confirm_notes?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          end_date: string
          end_time: string
          flags?: string[]
          fuel_end?: number | null
          fuel_start?: number | null
          id?: string
          km_end?: number | null
          km_start?: number | null
          notes?: string | null
          passengers?: number
          pickup_at?: string | null
          pickup_lat?: number | null
          pickup_lng?: number | null
          purpose: string
          reject_reason?: string | null
          return_at?: string | null
          return_lat?: number | null
          return_lng?: number | null
          return_notes?: string | null
          start_date: string
          start_time: string
          status?: string
          updated_at?: string
          user_id: string
          vehicle_id: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          block_waive_reason?: string | null
          block_waived_at?: string | null
          block_waived_by?: string | null
          confirm_notes?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          end_date?: string
          end_time?: string
          flags?: string[]
          fuel_end?: number | null
          fuel_start?: number | null
          id?: string
          km_end?: number | null
          km_start?: number | null
          notes?: string | null
          passengers?: number
          pickup_at?: string | null
          pickup_lat?: number | null
          pickup_lng?: number | null
          purpose?: string
          reject_reason?: string | null
          return_at?: string | null
          return_lat?: number | null
          return_lng?: number | null
          return_notes?: string | null
          start_date?: string
          start_time?: string
          status?: string
          updated_at?: string
          user_id?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_bookings_block_waived_by_fkey"
            columns: ["block_waived_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_bookings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_bookings_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_documents: {
        Row: {
          doc_type: string
          expiry_date: string | null
          file_path: string | null
          id: string
          policy_number: string | null
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          doc_type: string
          expiry_date?: string | null
          file_path?: string | null
          id?: string
          policy_number?: string | null
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          doc_type?: string
          expiry_date?: string | null
          file_path?: string | null
          id?: string
          policy_number?: string | null
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_documents_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_managers: {
        Row: {
          created_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_managers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_photos: {
        Row: {
          booking_id: string
          created_at: string
          created_by: string
          id: string
          kind: string
          lat: number | null
          lng: number | null
          storage_path: string
          taken_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          created_by: string
          id?: string
          kind: string
          lat?: number | null
          lng?: number | null
          storage_path: string
          taken_at?: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          created_by?: string
          id?: string
          kind?: string
          lat?: number | null
          lng?: number | null
          storage_path?: string
          taken_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_photos_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "vehicle_bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_service_settings: {
        Row: {
          last_service_km: number
          remind_before_km: number
          service_interval_km: number
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          last_service_km?: number
          remind_before_km?: number
          service_interval_km?: number
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          last_service_km?: number
          remind_before_km?: number
          service_interval_km?: number
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_service_settings_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: true
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicles: {
        Row: {
          color: string | null
          created_at: string
          current_km: number
          id: string
          is_active: boolean
          name: string
          plate_number: string
          updated_at: string
          year: number | null
        }
        ComputedFields: never
        Insert: {
          color?: string | null
          created_at?: string
          current_km?: number
          id?: string
          is_active?: boolean
          name: string
          plate_number: string
          updated_at?: string
          year?: number | null
        }
        Update: {
          color?: string | null
          created_at?: string
          current_km?: number
          id?: string
          is_active?: boolean
          name?: string
          plate_number?: string
          updated_at?: string
          year?: number | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      add_working_days: {
        Args: { p_date: string; p_n: number }
        Returns: string
      }
      adjust_leave_balance: {
        Args: {
          p_delta: number
          p_reason: string
          p_user_id: string
          p_year: number
        }
        Returns: undefined
      }
      approve_business_travel_request: {
        Args: { document_url_param?: string; request_id: string }
        Returns: undefined
      }
      approve_late_reason: {
        Args: { notes?: string; reason_id: string }
        Returns: undefined
      }
      approve_leave_request: {
        Args: { notes?: string; request_id: string }
        Returns: undefined
      }
      approve_overtime_request: {
        Args: { notes?: string; request_id: string }
        Returns: undefined
      }
      approve_unlock_letter: {
        Args: { p_hr_signature_data?: string; p_letter_id: string }
        Returns: undefined
      }
      attach_sick_letter: {
        Args: { p_path: string; p_request_id: string }
        Returns: undefined
      }
      attendance_notification_date: {
        Args: { p_date: string }
        Returns: string
      }
      can_manage_policy_parameters: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      check_attendance_thresholds: {
        Args: { p_reference_date: string; p_user_id: string }
        Returns: undefined
      }
      claim_attendance_push: {
        Args: Record<PropertyKey, never>
        Returns: {
          attendance_date: string
          fcm_token: string
          id: string
          message: string
          push_claim: string
          title: string
          user_id: string
        }[]
      }
      close_leave_year: { Args: { p_year: number }; Returns: undefined }
      compute_attendance_timing: {
        Args: { p_action: string; p_local_now: string; p_wh: Json }
        Returns: Json
      }
      create_attendance_violation: {
        Args: {
          p_attendance_id: string
          p_description?: string
          p_late_reason_id?: string
          p_source?: string
          p_user_id: string
          p_violation_date: string
          p_violation_type: string
        }
        Returns: string
      }
      decide_fine_objection: {
        Args: { p_approve: boolean; p_id: string; p_notes?: string }
        Returns: undefined
      }
      defer_leave_balance: {
        Args: {
          p_days: number
          p_from_year: number
          p_memo_path: string
          p_reason: string
          p_user_id: string
        }
        Returns: string
      }
      defer_long_leave: {
        Args: { p_id: string; p_new_expires: string; p_reason: string }
        Returns: undefined
      }
      ensure_leave_balance: {
        Args: { p_user_id: string; p_year: number }
        Returns: undefined
      }
      extend_employee_contract: {
        Args: {
          p_compensation_amount?: number
          p_compensation_month?: number
          p_compensation_reason?: string
          p_compensation_recommended?: number
          p_compensation_wage?: number
          p_compensation_year?: number
          p_contract_number: string
          p_disnaker_registered_date?: string
          p_employee_id: string
          p_end_date: string
          p_mode: string
          p_notes: string
          p_start_date: string
        }
        Returns: Json
      }
      finish_attendance_push: {
        Args: {
          p_claim: string
          p_id: string
          p_status: string
          p_token: string
        }
        Returns: undefined
      }
      get_attendance_discipline_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_attendance_discipline_dashboard_stats: {
        Args: { p_month?: string }
        Returns: Json
      }
      get_attendance_discipline_employee_rows: {
        Args: { p_month?: string }
        Returns: {
          account_status: string
          departemen: string
          full_name: string
          monthly_violations: number
          rolling_violations: number
          user_id: string
          warning_level: string
        }[]
      }
      get_biaya_jabatan_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_bpjs_config: { Args: Record<PropertyKey, never>; Returns: Json }
      get_my_wage_grade: { Args: Record<PropertyKey, never>; Returns: Json }
      get_business_travel_allowance_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_delegation_colleagues: {
        Args: Record<PropertyKey, never>
        Returns: {
          full_name: string
          id: string
          jabatan: string
        }[]
      }
      get_effective_work_hours: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_late_reason_window: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_low_leave_quota_employees: {
        Args: { threshold?: number }
        Returns: {
          full_name: string
          remaining_leave: number
          user_id: string
        }[]
      }
      get_monthly_violation_count: {
        Args: { p_month: string; p_user_id: string }
        Returns: number
      }
      get_overtime_exemptions: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          exempt: boolean
          hours: number
          jabatan: string
          overtime_date: string
          request_id: string
          special_compensation: boolean
          status: string
          user_id: string
        }[]
      }
      get_non_worker_ids: { Args: { p_date?: string }; Returns: string[] }
      get_office_locations: { Args: Record<PropertyKey, never>; Returns: Json }
      get_payroll_wage_bases: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_pph21_brackets_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_ptkp_config: { Args: Record<PropertyKey, never>; Returns: Json }
      get_rolling_3month_violation_count: {
        Args: { p_reference_date: string; p_user_id: string }
        Returns: number
      }
      get_sick_leave_status: { Args: { p_year: number }; Returns: Json }
      get_tax_withholder_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_unpaid_leave_status: { Args: { p_year: number }; Returns: Json }
      get_work_hours: { Args: Record<PropertyKey, never>; Returns: Json }
      get_work_hours_for_date: { Args: { p_date: string }; Returns: Json }
      grant_first_annual_leave: { Args: { p_today?: string }; Returns: number }
      grant_long_leave: { Args: { p_today?: string }; Returns: number }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      haversine_distance_meters: {
        Args: { lat1: number; lat2: number; lon1: number; lon2: number }
        Returns: number
      }
      is_admin_account: { Args: { p_user_id: string }; Returns: boolean }
      is_commissioner: { Args: { p_user_id: string }; Returns: boolean }
      is_discipline_admin: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_non_worker: {
        Args: { p_date?: string; p_user_id: string }
        Returns: boolean
      }
      is_overtime_exempt: {
        Args: { p_date: string; p_user: string }
        Returns: boolean
      }
      is_vehicle_manager: { Args: { p_uid: string }; Returns: boolean }
      late_reason_deadline_hours: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      list_backup_tables: {
        Args: Record<PropertyKey, never>
        Returns: {
          pk_columns: string[]
          table_name: string
        }[]
      }
      mark_notifications_seen: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      mark_sick_leave_without_letter: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      notify_late_reason_decision: {
        Args: { p_reason_id: string }
        Returns: undefined
      }
      payroll_period_end_date: {
        Args: { p_month: number; p_year: number }
        Returns: string
      }
      pkwt_months: {
        Args: { p_end: string; p_start: string }
        Returns: number
      }
      policy_param: { Args: { p_date: string; p_key: string }; Returns: Json }
      policy_param_internal: {
        Args: { p_date: string; p_key: string }
        Returns: Json
      }
      policy_param_validate: {
        Args: {
          p_allowed: Json
          p_kind: string
          p_max: number
          p_min: number
          p_value: Json
        }
        Returns: string
      }
      policy_parameter_copy_forward: {
        Args: { p_effective_from: string; p_note: string }
        Returns: Json
      }
      policy_parameter_create_version: {
        Args: {
          p_effective_from: string
          p_key: string
          p_note: string
          p_value: Json
        }
        Returns: string
      }
      policy_parameter_delete_version: {
        Args: { p_id: string; p_note: string }
        Returns: undefined
      }
      policy_parameter_update_version: {
        Args: { p_id: string; p_note: string; p_value: Json }
        Returns: undefined
      }
      policy_range_has_final_payroll: {
        Args: { p_from: string; p_until: string }
        Returns: boolean
      }
      preview_attendance_status: { Args: { p_action: string }; Returns: Json }
      preview_leave_allocation: {
        Args: { p_end: string; p_start: string }
        Returns: Json
      }
      reconcile_attendance_discipline: {
        Args: { p_attendance_id: string; p_month: string; p_user_id: string }
        Returns: undefined
      }
      record_pkwt_compensation: {
        Args: {
          p_amount: number
          p_contract_number: string
          p_employee_id: string
          p_end: string
          p_monthly_wage: number
          p_period_month: number
          p_period_year: number
          p_reason: string
          p_recommended: number
          p_start: string
        }
        Returns: Json
      }
      record_vehicle_block_days: {
        Args: {
          p_booking: Omit<
            Database["public"]["Tables"]["vehicle_bookings"]["Row"],
            Database["public"]["Tables"]["vehicle_bookings"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      reject_business_travel_request: {
        Args: { reason: string; request_id: string }
        Returns: undefined
      }
      reject_late_reason: {
        Args: { reason: string; reason_id: string }
        Returns: undefined
      }
      reject_leave_request: {
        Args: { reason: string; request_id: string }
        Returns: undefined
      }
      reject_overtime_request: {
        Args: { reason: string; request_id: string }
        Returns: undefined
      }
      reject_unlock_letter: {
        Args: { p_letter_id: string; p_reason: string }
        Returns: undefined
      }
      save_payroll_wage_bases: {
        Args: { p_overtime_base: string; p_thr_base: string }
        Returns: undefined
      }
      save_tax_withholder_config: {
        Args: {
          p_alamat: string
          p_kota_penerbitan: string
          p_nama: string
          p_nitku: string
          p_npwp: string
          p_penandatangan_nama: string
          p_penandatangan_nik_npwp: string
        }
        Returns: undefined
      }
      scan_missing_late_reasons: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      send_contract_reminders: {
        Args: { p_today?: string }
        Returns: {
          contract_end_date: string
          days_left: number
          employee_id: string
          notify_employee: boolean
          reminder_type: string
        }[]
      }
      send_late_reason_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      send_leave_expiry_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      send_policy_parameter_reminders: {
        Args: { p_today?: string }
        Returns: number
      }
      send_vehicle_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      set_late_reason_category: {
        Args: { p_category: string; p_late_reason_id: string }
        Returns: undefined
      }
      set_long_sick_flag: {
        Args: { p_flag: boolean; p_request_id: string }
        Returns: undefined
      }
      set_unlock_letter_document: {
        Args: { p_document_url: string; p_letter_id: string }
        Returns: undefined
      }
      snapshot_vehicle_block_history: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      split_leave_days_by_year: {
        Args: { p_end: string; p_start: string }
        Returns: {
          days: number
          year: number
        }[]
      }
      submit_fine_objection: {
        Args: {
          p_event_date: string
          p_event_type: string
          p_payroll_id: string
          p_reason: string
        }
        Returns: string
      }
      submit_late_reason: {
        Args: {
          p_attachment_url?: string
          p_attendance_id: string
          p_description?: string
          p_reason: string
        }
        Returns: string
      }
      submit_unlock_letter: {
        Args: {
          p_lock_id: string
          p_signature_data: string
          p_statement_text: string
        }
        Returns: string
      }
      suggest_contract_number: { Args: { p_date: string }; Returns: string }
      sync_profile_leave: { Args: { p_user_id: string }; Returns: undefined }
      unlock_account: {
        Args: {
          p_coaching_id: string
          p_lock_id: string
          p_unlock_letter_id: string
        }
        Returns: undefined
      }
      vehicle_approve: { Args: { p_booking_id: string }; Returns: undefined }
      vehicle_attendance_block_status: {
        Args: { p_date: string; p_user: string }
        Returns: Json
      }
      vehicle_attendance_day_exempt: {
        Args: { p_date: string; p_user: string }
        Returns: boolean
      }
      vehicle_calendar: {
        Args: { p_from: string; p_to: string; p_vehicle_id: string }
        Returns: {
          booking_id: string
          borrower_name: string
          departemen: string
          end_date: string
          end_time: string
          purpose: string
          start_date: string
          start_time: string
          status: string
        }[]
      }
      vehicle_cancel: { Args: { p_booking_id: string }; Returns: undefined }
      vehicle_confirm_return: {
        Args: { p_booking_id: string; p_notes: string }
        Returns: undefined
      }
      vehicle_due_reminders: {
        Args: Record<PropertyKey, never>
        Returns: {
          event_key: string
          message: string
          notif_type: string
          related_id: string
          title: string
          user_id: string
        }[]
      }
      vehicle_pickup: {
        Args: {
          p_booking_id: string
          p_fuel_start: number
          p_km_start: number
          p_lat: number
          p_lng: number
          p_photos: Json
        }
        Returns: undefined
      }
      vehicle_reject: {
        Args: { p_booking_id: string; p_reason: string }
        Returns: undefined
      }
      vehicle_request_booking: {
        Args: {
          p_end_date: string
          p_end_time: string
          p_passengers?: number
          p_purpose: string
          p_start_date: string
          p_start_time: string
          p_vehicle_id: string
        }
        Returns: string
      }
      vehicle_return: {
        Args: {
          p_booking_id: string
          p_fuel_end: number
          p_km_end: number
          p_lat: number
          p_lng: number
          p_notes: string
          p_photos: Json
        }
        Returns: undefined
      }
      vehicle_update_request: {
        Args: {
          p_booking_id: string
          p_end_date: string
          p_end_time: string
          p_passengers?: number
          p_purpose: string
          p_start_date: string
          p_start_time: string
        }
        Returns: undefined
      }
      vehicle_waive_block: {
        Args: { p_booking_id: string; p_reason: string }
        Returns: undefined
      }
      waive_attendance_violation: {
        Args: { p_note: string; p_violation_id: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "admin" | "employee" | "hr"
      attendance_status: "hadir" | "terlambat" | "pulang_cepat" | "tidak_hadir"
      leave_status: "pending" | "approved" | "rejected"
      leave_type:
        | "cuti_tahunan"
        | "izin"
        | "sakit"
        | "lupa_absen"
        | "izin_khusus"
        | "izin_tanpa_upah"
        | "istirahat_panjang"
        | "cuti_melahirkan"
        | "istirahat_keguguran"
        | "istirahat_haid"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "employee", "hr"],
      attendance_status: ["hadir", "terlambat", "pulang_cepat", "tidak_hadir"],
      leave_status: ["pending", "approved", "rejected"],
      leave_type: [
        "cuti_tahunan",
        "izin",
        "sakit",
        "lupa_absen",
        "izin_khusus",
        "izin_tanpa_upah",
        "istirahat_panjang",
        "cuti_melahirkan",
        "istirahat_keguguran",
        "istirahat_haid",
      ],
    },
  },
} as const
