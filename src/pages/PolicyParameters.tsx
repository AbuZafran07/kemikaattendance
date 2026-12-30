import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, Copy, History, Loader2, Lock, Pencil, Plus, RefreshCw, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PolicyVersionDialog, type PolicyVersionDialogMode } from "@/components/policy/PolicyVersionDialog";
import { usePolicyErrorMessage, usePolicyValueLabels } from "@/components/policy/policyText";
import { loadPolicyParameterSnapshot, type PolicyParameterSnapshot } from "@/lib/policyParameterData";
import {
  POLICY_GROUPS,
  groupVersionsByKey,
  isVersionLocked,
  resolvePolicyVersion,
  type PolicyParameterDefinition,
  type PolicyParameterVersion,
} from "@/lib/policyParameters";
import { formatPolicyValue } from "@/lib/policyValueDraft";

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function PolicyParameters() {
  const { t } = useTranslation();
  const errorMessage = usePolicyErrorMessage();
  const valueLabels = usePolicyValueLabels();
  const [snapshot, setSnapshot] = useState<PolicyParameterSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ definition: PolicyParameterDefinition; mode: PolicyVersionDialogMode } | null>(null);
  const [deleting, setDeleting] = useState<PolicyParameterVersion | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState(`${new Date().getFullYear() + 1}-01-01`);
  const [copyNote, setCopyNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setSnapshot(await loadPolicyParameterSnapshot());
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setLoadError(/policy_parameter|does not exist|schema cache/i.test(message) ? t("policyParams.notMigrated") : message);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const today = todayIso();
  const byKey = useMemo(() => groupVersionsByKey(snapshot?.versions ?? []), [snapshot]);

  const handleDelete = async () => {
    if (!deleting || !deleteReason.trim()) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc("policy_parameter_delete_version", { p_id: deleting.id, p_note: deleteReason.trim() });
      if (error) {
        toast.error(errorMessage(error.message));
        return;
      }
      toast.success(t("policyParams.deleted"));
      setDeleting(null);
      setDeleteReason("");
      load();
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!copyFrom || !copyNote.trim()) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("policy_parameter_copy_forward", {
        p_effective_from: copyFrom,
        p_note: copyNote.trim(),
      });
      if (error) {
        toast.error(errorMessage(error.message));
        return;
      }
      const result = (data ?? {}) as { created?: string[]; skipped?: string[] };
      toast.success(t("policyParams.copyAllDone", { created: result.created?.length ?? 0, skipped: result.skipped?.length ?? 0 }));
      setCopyOpen(false);
      setCopyNote("");
      load();
    } finally {
      setBusy(false);
    }
  };

  const renderParameter = (def: PolicyParameterDefinition) => {
    const versions = byKey.get(def.key) ?? [];
    const current = resolvePolicyVersion(versions, def.key, today);
    const upcoming = versions.filter((v) => v.effective_from > today);
    const requiredNow = def.required_from != null && !current && def.required_from <= today;
    return (
      <div key={def.key} className="rounded-lg border border-border p-3 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium">{t(`policyParams.params.${def.key}.label`)}</p>
            <p className="text-xs text-muted-foreground">{t(`policyParams.params.${def.key}.desc`)}</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setDialog({ definition: def, mode: { type: "create" } })}>
            <Plus className="mr-1.5 h-4 w-4" />
            {t("policyParams.newVersion")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("policyParams.current")}:</span>
          {current ? (
            <span className="font-semibold">{formatPolicyValue(def.value_kind, current.value, valueLabels)}</span>
          ) : (
            <Badge variant={requiredNow ? "destructive" : "secondary"}>{t("policyParams.notSet")}</Badge>
          )}
          {def.required_from && def.required_from > "2000-01-01" && (
            <Badge variant="outline">{t("policyParams.requiredFrom", { date: def.required_from })}</Badge>
          )}
          {upcoming.map((v) => (
            <Badge key={v.id} variant="secondary">
              {v.effective_from}: {formatPolicyValue(def.value_kind, v.value, valueLabels)}
            </Badge>
          ))}
        </div>

        {versions.length > 0 && (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
                <History className="mr-1.5 h-3.5 w-3.5" />
                {t("policyParams.history", { count: versions.length })}
                <ChevronDown className="ml-1 h-3.5 w-3.5" />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-2 space-y-2">
              {versions.map((v) => {
                const locked = isVersionLocked(v, snapshot?.finalizedPeriodEnds ?? []);
                return (
                  <div key={v.id} className="rounded-md bg-muted/40 p-2 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">
                        {v.effective_from} – {v.effective_until ?? t("policyParams.openEnded")}
                      </span>
                      <div className="flex items-center gap-1">
                        {locked ? (
                          <Badge variant="outline" className="gap-1" title={t("policyParams.lockedHint")}>
                            <Lock className="h-3 w-3" />
                            {t("policyParams.locked")}
                          </Badge>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={t("policyParams.editVersion")}
                              onClick={() => setDialog({ definition: def, mode: { type: "edit", version: v } })}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={t("policyParams.deleteVersion")}
                              onClick={() => setDeleting(v)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    <p>{formatPolicyValue(def.value_kind, v.value, valueLabels)}</p>
                    {v.note && <p className="text-muted-foreground">{v.note}</p>}
                  </div>
                );
              })}
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    );
  };

  return (
    <DashboardLayout>
      <div className="space-y-4 sm:space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3 px-1">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-2xl sm:text-3xl font-bold tracking-tight">
              <SlidersHorizontal className="h-6 w-6 text-primary" />
              {t("policyParams.title")}
            </h1>
            <p className="max-w-3xl text-sm text-muted-foreground">{t("policyParams.subtitle")}</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={load} disabled={loading}>
              <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="outline" onClick={() => setCopyOpen(true)} disabled={!snapshot}>
              <Copy className="mr-2 h-4 w-4" />
              {t("policyParams.copyAll")}
            </Button>
          </div>
        </div>

        {loading && !snapshot && <p className="text-sm text-muted-foreground">{t("policyParams.loading")}</p>}
        {loadError && (
          <Card className="border-destructive/40">
            <CardContent className="p-4 text-sm text-destructive">
              {t("policyParams.loadFailed")}: {loadError}
            </CardContent>
          </Card>
        )}

        {snapshot &&
          POLICY_GROUPS.map((group) => {
            const defs = snapshot.definitions.filter((d) => d.group_key === group.key);
            const links = "links" in group ? group.links : [];
            if (defs.length === 0 && links.length === 0) return null;
            return (
              <Card key={group.key}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-lg">{t(`policyParams.groups.${group.key}.title`)}</CardTitle>
                  <CardDescription>{t(`policyParams.groups.${group.key}.desc`)}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {group.key === "fine" && (
                    <Alert>
                      <AlertDescription>{t("disciplineFine.banner")}</AlertDescription>
                    </Alert>
                  )}
                  {defs.map(renderParameter)}
                  {links.length > 0 && (
                    <div className="text-sm">
                      <span className="text-muted-foreground">{t("policyParams.managedElsewhere")} </span>
                      {links.map((path, i) => (
                        <span key={path}>
                          {i > 0 && " · "}
                          <Link to={path} className="text-primary underline-offset-2 hover:underline">
                            {t(`policyParams.links.${path}`)}
                          </Link>
                        </span>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
      </div>

      {snapshot && dialog && (
        <PolicyVersionDialog
          open={Boolean(dialog)}
          onOpenChange={(open) => !open && setDialog(null)}
          definition={dialog.definition}
          mode={dialog.mode}
          snapshot={snapshot}
          onSaved={load}
        />
      )}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => !open && !busy && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("policyParams.deleteVersion")}</DialogTitle>
            <DialogDescription>{deleting && t("policyParams.deleteConfirm", { date: deleting.effective_from })}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="policy-delete-reason">{t("policyParams.deleteReason")}</Label>
            <Textarea id="policy-delete-reason" rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={busy}>
              {t("policyParams.cancel")}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={busy || !deleteReason.trim()}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("policyParams.deleteVersion")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={copyOpen} onOpenChange={(open) => !busy && setCopyOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("policyParams.copyAll")}</DialogTitle>
            <DialogDescription>{t("policyParams.copyAllDesc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="policy-copy-from">{t("policyParams.effectiveFrom")}</Label>
              <Input id="policy-copy-from" type="date" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="policy-copy-note">{t("policyParams.note")}</Label>
              <Textarea
                id="policy-copy-note"
                rows={2}
                value={copyNote}
                placeholder={t("policyParams.notePlaceholder")}
                onChange={(e) => setCopyNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCopyOpen(false)} disabled={busy}>
              {t("policyParams.cancel")}
            </Button>
            <Button onClick={handleCopy} disabled={busy || !copyFrom || !copyNote.trim()}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("policyParams.copyAll")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
