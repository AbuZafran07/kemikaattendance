import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { parsePolicyRpcError } from "@/lib/policyParameters";

/** Terjemahkan pesan error RPC parameter kebijakan menjadi kalimat yang jelas. */
export function usePolicyErrorMessage() {
  const { t } = useTranslation();
  return useCallback(
    (message: string | null | undefined) => {
      const { code, detail } = parsePolicyRpcError(message);
      if (!code) return message || t("policyParams.errors.unknown");
      const base = t(`policyParams.errors.${code}`);
      return detail ? `${base} ${t(`policyParams.errors.${detail}`, { defaultValue: "" })}`.trim() : base;
    },
    [t],
  );
}

/** Label untuk formatPolicyValue (ya/tidak, pola kerja). */
export function usePolicyValueLabels() {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      yes: t("policyParams.editor.yes"),
      no: t("policyParams.editor.no"),
      workType: (v: string) =>
        t(`policyParams.editor.options.${v}`, { defaultValue: t(`policyParams.editor.workTypes.${v}`, { defaultValue: v }) }),
    }),
    [t],
  );
}
