import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Award } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

interface MyWageGrade {
  grade: string;
  min?: number;
  max?: number;
  effective_from?: string;
}

const formatIdr = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

/** Grade skala upah milik karyawan sendiri (RPC get_my_wage_grade; null untuk akun super admin). */
export function MyWageGradeRow() {
  const { t } = useTranslation();
  const [grade, setGrade] = useState<MyWageGrade | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    supabase.rpc("get_my_wage_grade").then(({ data, error }) => {
      if (!cancelled) setGrade(error ? null : ((data ?? null) as unknown as MyWageGrade | null));
    });
    return () => { cancelled = true; };
  }, []);

  if (grade === undefined) return null;
  return (
    <div className="flex items-center gap-3">
      <Award className="h-5 w-5 text-muted-foreground" />
      <div>
        <p className="text-sm text-muted-foreground">{t("wageScale.profile.title")}</p>
        {!grade ? (
          <p className="font-medium">{t("wageScale.profile.empty")}</p>
        ) : (
          <>
            <p className="font-medium">{grade.grade}</p>
            {grade.min != null && grade.max != null ? (
              <p className="text-sm">
                {t("wageScale.profile.range")}: {formatIdr(grade.min)} – {formatIdr(grade.max)}
                {grade.effective_from && (
                  <span className="block text-xs text-muted-foreground">
                    {t("wageScale.profile.effective", { date: new Date(`${grade.effective_from}T00:00:00`).toLocaleDateString("id-ID") })}
                  </span>
                )}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">{t("wageScale.profile.noRange")}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
