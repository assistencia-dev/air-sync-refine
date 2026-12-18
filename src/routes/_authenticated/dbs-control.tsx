import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createClientUser } from "@/lib/admin.functions";
import { hasMyDbsControlAccess, listRhEmployeeRegistry, listRhEmployeeRegistryForManagement, listRhCollaboratorUsers, saveRhEmployeeRecord, saveRhEmployeeAccess, updateDbsControlTechnician, archiveDbsControlTechnician, deleteDbsControlTechnician, restoreDbsControlTechnician } from "@/lib/rh.functions";
import { getMyProfile } from "@/lib/admin-profile.functions";
import { MobileAdminNavigation } from "@/components/MobileAdminNavigation";
import { DbsOperationalInventoryPage } from "@/components/DbsOperationalInventoryPage";
import { DbsControlOfflinePreparation } from "@/components/DbsControlOfflinePreparation";
import { supabase } from "@/integrations/supabase/client";
import { applyDbsControlDelta, deleteDbsControlWorkOrder, getDbsControlCloudState, getDbsControlSyncCursor, getDbsControlDashboardSummary, auditDbsControlDatabase, uploadDbsControlOsAttachment, getDbsControlWorkOrderAudit, getDbsControlOperationalHistory, getDbsControlCatalogMasterData, saveDbsControlSiteMapCoordinates, geocodeDbsControlSiteAddress, saveDbsControlTechnicalResponsibilityProfile, recordDbsControlWorkOrderDeliveryReceipts, getDbsControlWorkOrderDeliveryReceiptStatus } from "@/lib/dbs-control.functions";
import {
  deleteDbsControlLocalSyncCommand,
  getDbsControlLocalSyncSummary,
  listDbsControlLocalSyncCommands,
  putDbsControlLocalSyncCommand,
  putDbsControlLocalSyncCommandDurably,
  recoverExpiredDbsControlLocalSyncCommands,
  updateDbsControlLocalSyncCommand,
  canSafelyAdoptDbsControlLegacyCommand,
  withDbsControlLocalSyncLock,
  type DbsControlLocalSyncCommand,
} from "@/lib/dbs-control.local-sync";
import { listRhFleetTechnicianLocations, listRhPontoEmployees, verifyRhDbsControlTechnician } from "@/lib/ponto.functions";
import {
  getFieldControlIntegrationStatus,
  saveFieldControlApiKey,
  testFieldControlConnection,
  syncFieldControl,
  getFieldControlImportedState,
  getFieldControlWorkOrderDetails,
} from "@/lib/fieldcontrol.functions";

// DBS CONTROL production hardening: collaborator mode remains backed by the canonical RH employee link.

function dbsControlHttpStatus(error: unknown) {
  const candidate = error as {
    status?: unknown;
    statusCode?: unknown;
    context?: { status?: unknown };
    response?: { status?: unknown };
    cause?: { status?: unknown; statusCode?: unknown; context?: { status?: unknown }; response?: { status?: unknown } };
  } | null;
  return Number(
    candidate?.status
      ?? candidate?.statusCode
      ?? candidate?.context?.status
      ?? candidate?.response?.status
      ?? candidate?.cause?.status
      ?? candidate?.cause?.statusCode
      ?? candidate?.cause?.context?.status
      ?? candidate?.cause?.response?.status
      ?? 0,
  );
}

function isDbsControlTransientError(error: unknown) {
  const status = dbsControlHttpStatus(error);
  const message = error instanceof Error ? error.message : String(error ?? "");
  // Supabase may wrap the HTTP response under context; gateway/server 5xx
  // must stay retryable or a durable local intent becomes a terminal error.
  const retryableServerError = status === 500 || (status >= 502 && status <= 599);
  return retryableServerError
    || [408, 425, 429].includes(status)
    || /(timeout|timed out|timeout manager|gateway|internal server error|server error|failed to fetch|fetch failed|network|connection reset|connection closed|temporarily unavailable|warp server error|request aborted|aborterror|econnreset|socket hang up|upstream)/i.test(message);
}

// A temporary gateway outage must not turn a durable local intent into a
// permanent error after a fixed number of attempts.  The delay is capped at
// 15 minutes so a device can recover without hammering PostgREST while still
// retrying automatically until the operator receives an ACK.
const DBS_CONTROL_SYNC_RETRY_DELAYS_MS = [5000, 15000, 45000, 120000, 300000, 900000];

function isLegacyAutomaticReconcileCommand(command: Pick<DbsControlLocalSyncCommand, "id" | "requestIds">) {
  return String(command.id).startsWith("reconcile:")
    || command.requestIds.some((requestId) => String(requestId).startsWith("reconcile:"));
}

const DBS_CONTROL_PERMANENT_CONFLICT_CODES = new Set([
  "DBS_OS_CONFLICT",
  "DBS_OS_COMPLETED_LOCKED",
  "DBS_OS_FIELD_FORBIDDEN",
  "DBS_OS_NOT_ASSIGNED",
  "DBS_OS_EMPLOYEE_NOT_FOUND",
  "DBS_OS_SIGNATURE_REQUIRED",
  "DBS_OS_STOCK_INSUFFICIENT",
  "DBS_OS_PART_NOT_FOUND",
  "DBS_OS_PART_REFERENCE_AMBIGUOUS",
  "DBS_OS_PART_QUANTITY_INVALID",
  "DBS_OS_ISSUE_FORBIDDEN",
  "DBS_OS_ISSUE_CLIENT_OUT_OF_SCOPE",
  "DBS_OS_ISSUE_CLIENT_INACTIVE",
  "DBS_OS_ISSUE_BASE_INACTIVE",
  "DBS_OS_ISSUE_SITE_INVALID",
  "DBS_OS_ISSUE_COMPANY_MISMATCH",
]);

function dbsControlConflictCode(conflict: unknown) {
  const item = conflict as { code?: unknown; error_code?: unknown; message?: unknown } | null;
  const explicit = String(item?.code ?? item?.error_code ?? "").trim();
  if (explicit) return explicit;
  const message = String(item?.message ?? "");
  return message.match(/DBS_OS_[A-Z_]+/)?.[0] ?? "DBS_OS_CONFLICT";
}

function dbsControlConflictIsPermanent(conflict: unknown) {
  return DBS_CONTROL_PERMANENT_CONFLICT_CODES.has(dbsControlConflictCode(conflict));
}

function dbsControlConflictIsAutoResolvable(conflict: unknown) {
  const code = dbsControlConflictCode(conflict);
  const message = String((conflict as { message?: unknown } | null)?.message ?? "")
    .trim()
    .toLocaleLowerCase("pt-BR");
  return code === "DBS_OS_COMPLETED_LOCKED"
    || /já foi conclu[ií]da|dados assinados.*protegidos|os conclu[ií]da.*protegida/.test(message);
}

function dbsControlUserFacingSyncMessage(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (/DBS_EQUIPMENT_BASE_REQUIRED/i.test(raw)) {
    return "Seu acesso precisa estar vinculado a uma base ativa com permissão para cadastrar equipamentos. Peça à administração para conferir seu vínculo no RH.";
  }
  if (/DBS_EQUIPMENT_CLIENT_OUT_OF_SCOPE|DBS_EQUIPMENT_CLIENT_INACTIVE|DBS_EQUIPMENT_CLIENT_NOT_FOUND/i.test(raw)) {
    return "O cliente selecionado não está disponível na sua base operacional. Confira o cliente autorizado no DBS CONTROL.";
  }
  if (/DBS_EQUIPMENT_TAG_DUPLICATE/i.test(raw)) {
    return "Já existe um equipamento com esta TAG para este cliente. Confira a identificação antes de tentar novamente.";
  }
  if (/DBS_EQUIPMENT_TAG_REQUIRED|DBS_EQUIPMENT_TAG_INVALID|DBS_EQUIPMENT_INVALID_DATE|DBS_EQUIPMENT_SITE_INVALID|DBS_EQUIPMENT_SITE_CLIENT_MISMATCH/i.test(raw)) {
    return raw.split(":").slice(1).join(":").trim() || "Confira os dados do equipamento e tente novamente.";
  }
  if (/DBS_EQUIPMENT_ID_ALREADY_USED|DBS_EQUIPMENT_ID_INVALID/i.test(raw)) {
    return "Não foi possível confirmar a identificação deste equipamento. O cadastro existente foi preservado; atualize a lista antes de tentar novamente.";
  }
  if (/invalid api key|missing supabase environment|jwt|unauthorized/i.test(raw)) {
    return "A conexão do ambiente precisa ser revisada. Os dados locais continuam preservados.";
  }
  if (isDbsControlTransientError(error)) {
    return "Conexão instável. A alteração foi preservada e será reenviada automaticamente.";
  }
  if (/DBS_OS_CONFLICT|conflito|alterada em outro/i.test(raw)) {
    return "Esta OS foi atualizada em outro dispositivo. A alteração ficou disponível para reconciliação.";
  }
  if (/DBS_OS_PART_REFERENCE_AMBIGUOUS/i.test(raw)) {
    return "Uma peça desta OS não pôde ser identificada com segurança no catálogo. A OS e as peças foram preservadas para conferência; nenhuma baixa de estoque foi feita.";
  }
  if (/DBS_OS_PART_QUANTITY_INVALID/i.test(raw)) {
    return "A quantidade de uma peça desta OS está inválida. A OS e as peças foram preservadas; nenhuma baixa de estoque foi feita.";
  }
  if (/DBS_OS_SIGNATURE_REQUIRED|assinatura do cliente.*obrigat/i.test(raw)) {
    return "Para concluir esta OS, primeiro registre a assinatura do cliente e confirme o envio para a nuvem.";
  }
  if (/DBS_OS_EMPLOYEE_NOT_FOUND|técnico.*(não existe|não possui|indisponível)|funcionário.*(não existe|não possui|indisponível)/i.test(raw)) {
    return "O técnico selecionado não está disponível no cadastro. Atualize a lista de colaboradores e tente novamente.";
  }
  return "Não foi possível sincronizar agora. A alteração foi preservada; tente novamente em instantes.";
}

function dbsControlRowIdentity(row: any) {
  return String(row?.id ?? row?.protocolo ?? row?.protocol ?? row?.numero ?? row?.codigo ?? row?.sku ?? row?.email ?? "").trim().toLocaleLowerCase("pt-BR");
}

function dbsControlOrderIdentity(row: any) {
  return [row?.protocolo, row?.protocol, row?.numero, row?.id]
    .map((value) => String(value ?? "").trim().toLocaleLowerCase("pt-BR"))
    .find(Boolean) ?? "";
}

function dbsControlStateOrderForConflict(state: unknown, conflict: unknown) {
  const candidate = conflict as { protocol?: unknown; work_order_id?: unknown; id?: unknown } | null;
  const protocol = String(candidate?.protocol ?? "").trim().toLocaleLowerCase("pt-BR");
  const id = String(candidate?.work_order_id ?? candidate?.id ?? "").trim().toLocaleLowerCase("pt-BR");
  const orders = state && typeof state === "object" && !Array.isArray(state)
    ? (state as { ordens?: unknown }).ordens
    : null;
  if (!Array.isArray(orders)) return null;
  return orders.find((order) => {
    const row = order as any;
    const rowId = String(row?.id ?? "").trim().toLocaleLowerCase("pt-BR");
    const rowProtocol = String(row?.protocolo ?? row?.protocol ?? row?.numero ?? "").trim().toLocaleLowerCase("pt-BR");
    return (protocol && rowProtocol === protocol) || (id && rowId === id);
  }) ?? null;
}

function dbsControlStateOrderIsCompleted(state: unknown, conflict: unknown) {
  const order = dbsControlStateOrderForConflict(state, conflict) as any;
  const status = String(order?.status ?? order?.situacao ?? order?.statusOS ?? "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return ["concluida", "concluido", "completed", "complete"].includes(status);
}

function dbsControlStateOrderIsDeleted(state: unknown, conflict: unknown) {
  const order = dbsControlStateOrderForConflict(state, conflict) as any;
  return Boolean(order?.deleted_at ?? order?.deletedAt ?? order?.excluidaEm);
}

function dbsControlStateOrderIsCancelled(state: unknown, conflict: unknown) {
  const order = dbsControlStateOrderForConflict(state, conflict) as any;
  const status = String(order?.status ?? order?.situacao ?? order?.statusOS ?? "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
  return ["cancelada", "cancelado", "cancelled", "canceled", "cancel"].includes(status);
}

function dbsControlStableConflictValue(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(dbsControlStableConflictValue).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map((key) =>
      JSON.stringify(key) + ":" + dbsControlStableConflictValue(record[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value) ?? String(value);
}

function dbsControlConflictChecklistMatches(local: any, canonical: any) {
  // A newer version and an equal status do not prove that execution details
  // were committed. In particular, technician checklist marks must match
  // before an open OS conflict can be quarantined as already applied.
  const fields = ["checklistTecnico", "checklist", "parametrosOperacionais"];
  return fields.every((field) =>
    !Object.prototype.hasOwnProperty.call(local, field)
    || dbsControlStableConflictValue(local[field]) === dbsControlStableConflictValue(canonical?.[field])
  );
}

function dbsControlComparableStatus(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
}

function dbsControlConflictChangeForOrder(command: Pick<DbsControlLocalSyncCommand, "changes">, conflict: unknown) {
  const candidate = conflict as { protocol?: unknown; work_order_id?: unknown; id?: unknown } | null;
  const protocol = String(candidate?.protocol ?? "").trim().toLocaleLowerCase("pt-BR");
  const id = String(candidate?.work_order_id ?? candidate?.id ?? "").trim().toLocaleLowerCase("pt-BR");
  const rows = command.changes && Array.isArray(command.changes.ordens) ? command.changes.ordens : [];
  return rows.find((row: any) => {
    const rowId = String(row?.id ?? "").trim().toLocaleLowerCase("pt-BR");
    const rowProtocol = String(row?.protocolo ?? row?.protocol ?? row?.numero ?? "").trim().toLocaleLowerCase("pt-BR");
    return (protocol && rowProtocol === protocol) || (id && rowId === id);
  }) ?? null;
}

/**
 * A conflict can be quarantined automatically only when it is terminal
 * (completed/cancelled/deleted), or when the newer canonical version matches both the
 * requested status and every execution checklist field carried by the local
 * intent. Equal status alone is not proof that the technician's checklist
 * was saved. Unresolved differences remain available for explicit review.
 * The original payload is always preserved in quarantine, never deleted.
 */
function dbsControlConflictAlreadyApplied(state: unknown, command: Pick<DbsControlLocalSyncCommand, "changes" | "conflicts">) {
  const conflicts = Array.isArray(command.conflicts) ? command.conflicts : [];
  if (!conflicts.length) return false;
  return conflicts.every((conflict) => {
    const canonical = dbsControlStateOrderForConflict(state, conflict) as any;
    if (!canonical) return false;
    if (dbsControlStateOrderIsCompleted(state, conflict)
      || dbsControlStateOrderIsDeleted(state, conflict)
      || dbsControlStateOrderIsCancelled(state, conflict)) return true;

    const local = dbsControlConflictChangeForOrder(command, conflict) as any;
    if (!local) return false;
    const canonicalVersion = Number(canonical?.version);
    const expectedVersion = Number(
      local?.expected_version
      ?? local?.expectedVersion
      ?? local?.version
      ?? (conflict as any)?.expected_version
      ?? (conflict as any)?.version,
    );
    if (!Number.isFinite(canonicalVersion) || !Number.isFinite(expectedVersion) || canonicalVersion <= expectedVersion) return false;

    const requestedStatus = dbsControlComparableStatus(local?.status ?? local?.situacao ?? local?.statusOS);
    const canonicalStatus = dbsControlComparableStatus(canonical?.status ?? canonical?.situacao ?? canonical?.statusOS);
    return Boolean(
      requestedStatus
      && canonicalStatus
      && requestedStatus === canonicalStatus
      && dbsControlConflictChecklistMatches(local, canonical)
    );
  });
}

function dbsControlSelectConflictingChanges(changes: Record<string, any[]> | null, conflicts: any[]) {
  if (!changes) return null;
  const keys = new Set((conflicts ?? []).map((conflict) => String(conflict?.protocol ?? "").trim().toLocaleLowerCase("pt-BR")).filter(Boolean));
  const selected: Record<string, any[]> = {};
  for (const [key, rows] of Object.entries(changes)) {
    if (!Array.isArray(rows)) continue;
    if (key !== "ordens") {
      // Master-data deltas are committed before an OS conflict is reported and
      // must not be replayed with the same idempotency batch.
      continue;
    }
    const matching = rows.filter((row) => {
      const identity = dbsControlOrderIdentity(row);
      return identity && keys.has(identity);
    });
    if (matching.length) selected[key] = matching;
  }
  return Object.keys(selected).length ? selected : null;
}

function dbsControlSubtractChanges(changes: Record<string, any[]> | null, excluded: Record<string, any[]> | null) {
  if (!changes) return null;
  if (!excluded) return changes;
  const result: Record<string, any[]> = {};
  for (const [key, rows] of Object.entries(changes)) {
    if (!Array.isArray(rows)) continue;
    const excludedRows = new Set((excluded[key] ?? []).map((row) => key === "ordens" ? dbsControlOrderIdentity(row) : dbsControlRowIdentity(row)).filter(Boolean));
    const remaining = rows.filter((row) => {
      const identity = key === "ordens" ? dbsControlOrderIdentity(row) : dbsControlRowIdentity(row);
      return !identity || !excludedRows.has(identity);
    });
    if (remaining.length) result[key] = remaining;
  }
  return Object.keys(result).length ? result : null;
}

async function withDbsControlTransientRetry<T>(operation: () => Promise<T>) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isDbsControlTransientError(error) || attempt === 2) throw error;
      const delayMs = Math.min(2000, 500 * (2 ** attempt));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Falha transitória do DBS CONTROL.");
}

export const Route = createFileRoute("/_authenticated/dbs-control")({
  head: () => ({ meta: [{ title: "DBS CONTROL · DBS Air" }, { name: "robots", content: "noindex" }] }),
  component: DbsControlPage,
});

function dbsControlStateHasData(state: Record<string, unknown> | null | undefined) {
  if (!state) return false;
  const keys = ["tecnicos", "clientes", "equipamentos", "pecas", "servicos", "compras", "ordens"];
  return keys.some((key) => Array.isArray(state[key]) && (state[key] as unknown[]).length > 0);
}

function dbsControlClone<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

const DBS_CONTROL_PROTECTED_ARRAYS = ["tecnicos", "clientes", "equipamentos", "pecas", "servicos", "compras", "ordens"];

function mergeDbsControlChanges(current: Record<string, any[]> | null, incoming: Record<string, any[]>) {
  const merged: Record<string, any[]> = { ...(current ?? {}) };
  for (const [key, values] of Object.entries(incoming)) {
    if (!Array.isArray(values)) continue;
    const existing = Array.isArray(merged[key]) ? merged[key] : [];
    const identity = (row: any) => String(row?.id ?? row?.protocolo ?? row?.protocol ?? row?.numero ?? row?.codigo ?? row?.sku ?? "");
    const byId = new Map(existing.map((row) => [identity(row), row]));
    for (const row of values) {
      const id = identity(row);
      if (!id) {
        byId.set(`${key}:${byId.size}`, row);
      } else {
        byId.set(id, { ...(byId.get(id) ?? {}), ...row });
      }
    }
    merged[key] = [...byId.values()];
  }
  return merged;
}

function dbsControlStateIsSmallerThan(localState: Record<string, unknown> | null | undefined, cloudState: Record<string, unknown> | null | undefined) {
  if (!localState || !cloudState) return Boolean(localState && dbsControlStateHasData(localState));
  return DBS_CONTROL_PROTECTED_ARRAYS.some((key) => {
    const localCount = Array.isArray(localState[key]) ? (localState[key] as unknown[]).length : 0;
    const cloudCount = Array.isArray(cloudState[key]) ? (cloudState[key] as unknown[]).length : 0;
    return localCount > cloudCount;
  });
}

function mergeDbsControlStates(
  cloudState: Record<string, unknown>,
  localState: Record<string, unknown> | null,
) {
  if (!localState) return cloudState;

  // The shared cloud snapshot is authoritative for fields already populated.
  // Local-only records are retained, and local non-empty fields may fill cloud blanks,
  // but an old phone/browser snapshot must never overwrite newer cloud values.
  const merged: Record<string, unknown> = { ...localState, ...cloudState };
  const arrayKeys = new Set([
    ...Object.keys(cloudState).filter((key) => Array.isArray(cloudState[key])),
    ...Object.keys(localState).filter((key) => Array.isArray(localState[key])),
  ]);

  const identity = (item: unknown): string => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const row = item as Record<string, unknown>;
      for (const key of ["id", "employeeId", "protocolo", "protocol", "sku", "email", "fieldControlId"]) {
        const value = row[key];
        if (value !== null && value !== undefined && String(value).trim()) {
          return key + ":" + String(value).trim().toLocaleLowerCase("pt-BR");
        }
      }
    }
    return "value:" + JSON.stringify(item);
  };

  const hasValue = (value: unknown) =>
    value !== null && value !== undefined && !(typeof value === "string" && value.trim() === "");

  for (const key of arrayKeys) {
    const cloudRows = Array.isArray(cloudState[key]) ? cloudState[key] as unknown[] : [];
    const localRows = Array.isArray(localState[key]) ? localState[key] as unknown[] : [];
    const rows = new Map<string, unknown>();

    for (const row of cloudRows) rows.set(identity(row), row);
    for (const row of localRows) {
      const id = identity(row);
      const existing = rows.get(id);
      if (existing !== undefined && row && typeof existing === "object" && typeof row === "object" && !Array.isArray(existing) && !Array.isArray(row)) {
        const localRecord = row as Record<string, unknown>;
        const cloudRecord = existing as Record<string, unknown>;
        const combined: Record<string, unknown> = { ...localRecord };
        for (const [field, value] of Object.entries(cloudRecord)) {
          if (hasValue(value) || !hasValue(combined[field])) combined[field] = value;
        }

        // Uma resposta de nuvem atrasada não pode reabrir uma OS que o próprio
        // dispositivo já marcou como concluída. A nuvem continua prevalecendo
        // quando ela também confirma a conclusão ou possui dados mais recentes.
        if (key === "ordens") {
          const isCompleted = (value: unknown) =>
            ["concluída", "concluida", "concluído", "concluido"].includes(
              String(value ?? "").trim().toLocaleLowerCase("pt-BR"),
            );
          if (isCompleted(localRecord.status) && !isCompleted(cloudRecord.status)) {
            combined.status = localRecord.status;
            for (const field of [
              "diagnostico",
              "trabalhoExecutado",
              "observacao",
              "observacaoTecnico",
              "observacaoComplementarTecnico",
              "assinatura",
              "assinaturaEm",
              "concluidoEm",
              "concluidoPorEmployeeId",
              "fotoAntes",
              "fotoDepois",
            ]) {
              if (hasValue(localRecord[field])) combined[field] = localRecord[field];
            }
          }
        }
        rows.set(id, combined);
      } else if (existing === undefined) {
        rows.set(id, row);
      }
    }
    merged[key] = [...rows.values()];
  }

  return merged;
}

type DbsMaterialsSection = "parts" | "purchases";

function mountDbsMaterialsPortal(frame: HTMLIFrameElement | null, section: DbsMaterialsSection): HTMLElement | null {
  const frameDocument = frame?.contentDocument;
  if (!frameDocument) return null;
  const tabId = section === "purchases" ? "tab-compras" : "tab-pecas";
  const tab = frameDocument.getElementById(tabId);
  if (!tab) return null;

  // Keep the real DBS CONTROL tab and menu. Legacy static forms are hidden,
  // not deleted; the operational React module is mounted inside that tab.
  for (const child of Array.from(tab.children) as HTMLElement[]) {
    if (child.dataset.dbsMaterialsReactRoot === "true") continue;
    if (child.dataset.dbsMaterialsPreviousHidden == null) {
      child.dataset.dbsMaterialsPreviousHidden = child.hidden ? "true" : "false";
    }
    child.hidden = true;
  }

  let root = tab.querySelector<HTMLElement>('[data-dbs-materials-react-root="true"]');
  if (!root) {
    root = frameDocument.createElement("div");
    root.dataset.dbsMaterialsReactRoot = "true";
    root.style.width = "100%";
    root.style.minHeight = "100%";
    tab.appendChild(root);
  }

  // Mirror the authenticated app's CSS into this same-origin iframe so the
  // portal renders with the same utility classes as the surrounding product.
  for (const source of Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'))) {
    const key = source.tagName.toLowerCase() === "link"
      ? (source as HTMLLinkElement).href
      : (source.textContent || "").slice(0, 120);
    if (!key) continue;
    const alreadyCopied = Array.from(frameDocument.head.querySelectorAll("[data-dbs-parent-style]"))
      .some((node) => node.getAttribute("data-dbs-parent-style") === key);
    if (alreadyCopied) continue;
    const clone = source.cloneNode(true) as HTMLElement;
    clone.setAttribute("data-dbs-parent-style", key);
    frameDocument.head.appendChild(clone);
  }

  return root;
}

function DbsControlMapsLaunchDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const embedded = window.top !== window.self;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [copyStatus, setCopyStatus] = useState("");

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus("Link copiado. Cole-o em uma nova aba para abrir o Google Maps.");
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
      setCopyStatus("Não foi possível copiar automaticamente. O link está selecionado; pressione Ctrl+C.");
    }
  };

  return (
    <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950/60 p-4" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="dbs-maps-launch-title" className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-sky-700">DBS Control · Navegação</p>
            <h2 id="dbs-maps-launch-title" className="mt-1 text-lg font-black text-slate-900">Abrir rota no Google Maps</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-xl font-bold text-slate-500 hover:bg-slate-50">×</button>
        </div>

        {embedded ? (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-900">
            O DBS Air está aberto dentro de uma prévia incorporada, que bloqueia a navegação externa por segurança. Copie o endereço abaixo e cole-o em uma nova aba do navegador. No sistema aberto diretamente em sua própria aba, o botão de abertura funciona normalmente.
          </p>
        ) : (
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            O Google Maps será aberto nesta mesma aba. Para voltar ao DBS Control, use o botão Voltar do navegador.
          </p>
        )}

        <label htmlFor="dbs-maps-launch-url" className="mt-4 block text-[11px] font-bold uppercase tracking-wide text-slate-500">Endereço da rota</label>
        <input
          ref={inputRef}
          id="dbs-maps-launch-url"
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
        />

        {copyStatus && <p role="status" aria-live="polite" className="mt-2 text-xs font-semibold text-emerald-700">{copyStatus}</p>}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700 hover:bg-slate-50">Fechar</button>
          <button type="button" onClick={() => void copyUrl()} className="min-h-11 rounded-xl border border-sky-200 bg-sky-50 px-4 text-sm font-bold text-sky-800 hover:bg-sky-100">Copiar link</button>
          {!embedded && (
            <button type="button" onClick={() => window.location.assign(url)} className="min-h-11 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white hover:bg-sky-800">
              Abrir Google Maps
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function DbsControlPage() {
  const navigate = useNavigate();
  const profile = useQuery({ queryKey: ["me"], queryFn: () => getMyProfile() });
  const access = useQuery({ queryKey: ["my-dbs-control-access"], queryFn: () => hasMyDbsControlAccess(), retry: false, staleTime: 0, refetchOnMount: "always" });
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Serialize writes from this browser so an earlier slow request cannot finish
  // after a newer request and overwrite the latest snapshot.
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingChangesRef = useRef<Record<string, any[]> | null>(null);
  const pendingBatchIdRef = useRef<string | null>(null);
  const saveInFlightRef = useRef(false);
  const pendingSaveRequestIdsRef = useRef<string[]>([]);
  // A second edit arriving while the first RPC is in flight is kept as a
  // separate durable command. Merging it into the in-flight payload would
  // replay the first intent with a new idempotency key after a reload.
  const queuedChangesRef = useRef<Record<string, any[]> | null>(null);
  const queuedBatchIdRef = useRef<string | null>(null);
  const queuedRequestIdsRef = useRef<string[]>([]);
  const localSyncCommandsRef = useRef<Map<string, DbsControlLocalSyncCommand>>(new Map());
  const localSyncHydrationRef = useRef<Promise<void> | null>(null);
  const localSyncRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef(0);
  const retryPendingSaveRef = useRef<((manual?: boolean) => void) | null>(null);
  const cloudReadyRef = useRef(false);
  const cloudUpdatedAtRef = useRef<string | null>(null);
  const syncCursorRef = useRef<string | null>(null);
  const localRecoveryStateRef = useRef<Record<string, unknown> | null>(null);
  const employeeModeRef = useRef(false);
  const employeeFrameDocumentRef = useRef<Document | null>(null);
  const readyHydrationInFlightRef = useRef(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [employeeOfflineState, setEmployeeOfflineState] = useState<Record<string, unknown> | null>(null);
  const [mapsLaunchUrl, setMapsLaunchUrl] = useState<string | null>(null);
  // Cada menu mantém sua própria raiz React e seu próprio estado dentro
  // da aba correspondente do iframe. Alternar de tela não troca a rota.
  const [inventoryPortals, setInventoryPortals] = useState<Partial<Record<DbsMaterialsSection, {
    target: HTMLElement;
    quoteId: string;
    initialRequestType?: "new_part";
    initialWorkOrderId?: string;
    requestToken: number;
  }>>>({});
  const [employeeMaterialRequestOpen, setEmployeeMaterialRequestOpen] = useState(false);
  const [employeeMaterialRequestToken, setEmployeeMaterialRequestToken] = useState(0);
  const [employeeMaterialRequestWorkOrderId, setEmployeeMaterialRequestWorkOrderId] = useState("");

  // O HTML legado pode chegar do CDN sem o último asset de navegação. O shell
  // autenticado reaplica apenas a apresentação do colaborador no carregamento
  // do iframe, sem tocar nos dados nem nos handlers de negócio.
  const handleEmployeeFrameLoad = () => {
    const frame = iframeRef.current;
    // The static shell can finish loading before React's message listener on
    // a suspended/mobile tab.  The shell treats this as an explicit handshake
    // and sends DBS_CONTROL_READY again, so the first cloud hydration is never
    // lost just because of load ordering.
    frame?.contentWindow?.postMessage({ type: "DBS_CONTROL_PARENT_READY" }, window.location.origin);
    setInventoryPortals({});
    if (!employeeModeRef.current) return;
    const frameDocument = frame?.contentDocument;
    if (!frameDocument) return;

    const employeeTitles: Record<string, [string, string]> = {
      "tab-dashboard": ["Meu painel", "Progresso e operação do colaborador"],
      "tab-pwa": ["Atendimentos", "Execução das ordens atribuídas ao colaborador"],
      "tab-nova-os": ["Emitir OS", "Nova ordem dentro da base vinculada"],
    };
    const syncEmployeeFrameUi = () => {
      const activeId = frameDocument.querySelector<HTMLElement>(".tab-view.active")?.id ?? "tab-dashboard";
      const meta = employeeTitles[activeId] ?? employeeTitles["tab-dashboard"];
      const title = frameDocument.getElementById("view-title");
      const subtitle = frameDocument.getElementById("view-subtitle");
      if (title) title.textContent = meta[0];
      if (subtitle) subtitle.textContent = meta[1];
      frameDocument.querySelectorAll<HTMLElement>("main > header .dbs-employee-issue-cta, main > header .btn-primary, main > header .dbs-secondary-menu").forEach((element) => {
        element.style.setProperty("display", "none", "important");
      });
    };

    // The iframe element survives route changes, while its document is
    // replaced on every reload.  Bind against the document identity instead
    // of a dataset flag on the iframe, otherwise a reload leaves the visible
    // buttons with listeners attached to a dead document.
    if (employeeFrameDocumentRef.current !== frameDocument) {
      employeeFrameDocumentRef.current = frameDocument;
      // Bind the session controls from the authenticated shell itself.  The
      // legacy HTML keeps an inline fallback for standalone use, but relying
      // only on postMessage made these controls appear clickable while doing
      // nothing after a suspended tab/hot reload.  Removing the inline handler
      // here avoids duplicate sign-out requests and makes the action direct,
      // observable and keyboard accessible.
      const backButton = frameDocument.querySelector<HTMLButtonElement>("[data-dbs-session-action=back]");
      const logoutButton = frameDocument.querySelector<HTMLButtonElement>("[data-dbs-session-action=logout]");
      if (backButton) {
        backButton.removeAttribute("onclick");
        backButton.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          backButton.setAttribute("aria-busy", "true");
          navigate({ to: "/folha-ponto", replace: true });
        });
      }
      if (logoutButton) {
        logoutButton.removeAttribute("onclick");
        logoutButton.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (logoutButton.getAttribute("aria-busy") === "true") return;
          logoutButton.setAttribute("aria-busy", "true");
          logoutButton.setAttribute("disabled", "true");
          logoutButton.textContent = "Saindo…";
          try {
            await supabase.auth.signOut();
          } finally {
            navigate({ to: "/login", replace: true });
          }
        });
      }
      frameDocument.addEventListener("click", () => window.setTimeout(syncEmployeeFrameUi, 0), true);
    }
    syncEmployeeFrameUi();
  };

  useEffect(() => {
    const syncOwnerUserId = String(profile.data?.id ?? "").trim();
    const syncEmployeeId = String(access.data?.employee?.id ?? "").trim();
    // Wait for both the authenticated DBS profile and the RH access decision.
    // The employee ID is required before a legacy command can be safely adopted.
    if (!syncOwnerUserId || access.isLoading || access.isError || !access.data?.enabled) return;

    const logSyncEvent = (event: string, details: Record<string, unknown> = {}) => {
      const entry = JSON.stringify({ scope: "dbs-control-sync", event, at: new Date().toISOString(), ...details });
      if (event.includes("error") || event.includes("conflict") || event.includes("retry")) console.warn(entry);
      else console.info(entry);
    };
    // One browser tab can receive a realtime event, regain focus and finish a
    // save at practically the same time.  Share one authoritative read across
    // those paths instead of opening one PostgREST fan-out per trigger.  This
    // is a request coalescer only; the server-side relational read remains the
    // source of truth and writes are never merged into the response.
    let cloudStateRequestInFlight: Promise<any> | null = null;
    const getCloudStateSingleFlight = (): Promise<any> => {
      if (cloudStateRequestInFlight) return cloudStateRequestInFlight;
      const request = withDbsControlTransientRetry(() => getDbsControlCloudState());
      cloudStateRequestInFlight = request.finally(() => {
        cloudStateRequestInFlight = null;
      });
      return cloudStateRequestInFlight;
    };
    let dashboardSummaryInFlight: ReturnType<typeof getDbsControlDashboardSummary> | null = null;
    const sendDashboardSummary = () => {
      if (dashboardSummaryInFlight) return;
      const request = getDbsControlDashboardSummary();
      dashboardSummaryInFlight = request.finally(() => {
        dashboardSummaryInFlight = null;
      });
      void dashboardSummaryInFlight
        .then((summary) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DASHBOARD_SUMMARY",
            summary,
          }, window.location.origin);
        })
        .catch((error) => {
          // KPI failure must never block OS reads/writes; the relational path remains authoritative.
          logSyncEvent("dashboard_summary_error", {
            message: error instanceof Error ? error.message : "Falha ao carregar os indicadores agregados.",
          });
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DASHBOARD_SUMMARY_ERROR",
            error: error instanceof Error ? error.message : "Não foi possível carregar os indicadores.",
          }, window.location.origin);
        });
    };

    const postLocalSyncStatus = async (fallbackStatus?: "synced" | "pending" | "conflict" | "error") => {
      const summary = await getDbsControlLocalSyncSummary(syncOwnerUserId);
      const pendingCount = summary.pending + summary.sending + summary.error;
      const failedCommand = [...localSyncCommandsRef.current.values()]
        .filter((command) => ["pending", "sending", "error", "conflict"].includes(command.status) && Boolean(command.lastError))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      const status = summary.conflict > 0
        ? "conflict"
        : pendingCount > 0
          ? "pending"
          : summary.unassigned > 0
            ? "synced"
            : (fallbackStatus ?? "synced");
      const messages: string[] = [];
      if (summary.unassigned > 0) {
        messages.push(`Há ${summary.unassigned} registro(s) de uma fila antiga sem identificação segura de login. Permanecem preservados no aparelho e não serão enviados por outra conta.`);
      }
      if (failedCommand?.lastError) {
        messages.push(`Nova tentativa pendente: ${String(failedCommand.lastError).slice(0, 500)}. A intenção local foi preservada.`);
      }
      iframeRef.current?.contentWindow?.postMessage({
        type: "DBS_CONTROL_SYNC_STATUS",
        status,
        pendingCount,
        localQueue: summary,
        error: messages.length ? messages.join(" ") : undefined,
      }, window.location.origin);
    };

    const persistLocalSyncCommand = async ({
      id,
      changes,
      requestIds,
      status = "pending",
      nextAttemptAt = Date.now(),
      lastError = null,
      conflicts,
      attempts,
      leaseUntil = null,
    }: {
      id: string;
      changes: Record<string, any[]>;
      requestIds: string[];
      status?: DbsControlLocalSyncCommand["status"];
      nextAttemptAt?: number;
      lastError?: string | null;
      conflicts?: unknown[];
      attempts?: number;
      leaseUntil?: number | null;
    }) => {
      const existing = localSyncCommandsRef.current.get(id);
      const command: DbsControlLocalSyncCommand = {
        id,
        ownerUserId: existing?.ownerUserId ?? syncOwnerUserId,
        requestIds: [...new Set([...(existing?.requestIds ?? []), ...requestIds].filter(Boolean))],
        changes: dbsControlClone(changes) as Record<string, any[]>,
        status,
        attempts: Number(attempts ?? existing?.attempts ?? 0),
        createdAt: Number(existing?.createdAt ?? Date.now()),
        updatedAt: Date.now(),
        nextAttemptAt,
        leaseUntil,
        lastError,
        conflicts: conflicts ?? existing?.conflicts,
      };
      let durable = false;
      try {
        await putDbsControlLocalSyncCommandDurably(command);
        durable = true;
      } catch (error) {
        // Preserve the in-memory intent for a possible online retry, but never
        // acknowledge it as an offline-safe save unless IndexedDB committed it.
        console.warn("DBS CONTROL: fila durável indisponível; intenção mantida somente na sessão.", error);
        await putDbsControlLocalSyncCommand(command);
      }
      localSyncCommandsRef.current.set(id, command);
      return { ...command, durable };
    };

    const findNextRetryableLocalCommand = (force = false) => {
      const now = Date.now();
      return [...localSyncCommandsRef.current.values()]
        .filter((command) => {
          if (command.status === "conflict" || command.status === "quarantined") return false;
          // A live lease belongs to another tab/session. Never force a second
          // request for it; recoverExpiredDbsControlLocalSyncCommands(Date.now(), syncOwnerUserId) is the
          // only path allowed to reclaim a sending command.
          if (command.status === "sending" && Number(command.leaseUntil ?? 0) > now) return false;
          if (force) return command.status === "pending" || command.status === "error" || command.status === "sending";
          return (command.status === "pending" || command.status === "sending") && Number(command.nextAttemptAt ?? 0) <= now;
        })
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0] ?? null;
    };

    const promoteNextLocalSyncCommand = (force = false) => {
      if (pendingChangesRef.current || saveInFlightRef.current) return false;
      const next = findNextRetryableLocalCommand(force);
      if (!next) return false;
      pendingChangesRef.current = dbsControlClone(next.changes);
      pendingBatchIdRef.current = next.id;
      pendingSaveRequestIdsRef.current = [...next.requestIds];
      return true;
    };

    const hasUnambiguousDbsEquipmentOsReference = (changes: Record<string, any>) => {
      const equipmentRows = Array.isArray(changes?.equipamentos) ? changes.equipamentos : [];
      const orderRows = Array.isArray(changes?.ordens) ? changes.ordens : [];
      if (!equipmentRows.length || !orderRows.length) return false;
      const isUuid = (value: unknown) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? "").trim());

      return equipmentRows.every((equipment: any) => {
        const explicitOrderId = String(
          equipment?.ordemServicoId ?? equipment?.workOrderId ?? equipment?.work_order_id ?? "",
        ).trim();
        if (isUuid(explicitOrderId)) return true;

        const equipmentId = String(equipment?.id ?? "").trim();
        if (!isUuid(equipmentId)) return false;
        const candidates = new Set<string>();
        for (const order of orderRows) {
          const linkedIds = [
            ...(Array.isArray(order?.equipamentosIds) ? order.equipamentosIds : []),
            ...(Array.isArray(order?.equipamentoIds) ? order.equipamentoIds : []),
            ...(order?.equipamentoId ? [order.equipamentoId] : []),
          ].map((value: unknown) => String(value ?? "").trim()).filter(Boolean);
          if (!linkedIds.includes(equipmentId)) continue;
          const orderId = String(order?.id ?? order?.workOrderId ?? order?.work_order_id ?? "").trim();
          if (isUuid(orderId)) candidates.add(orderId.toLowerCase());
        }
        return candidates.size === 1;
      });
    };

    const hydrateLocalSyncQueue = async () => {
      if (localSyncHydrationRef.current) return localSyncHydrationRef.current;
      localSyncHydrationRef.current = (async () => {
        // Pre-isolation commands have no ownerUserId. Never attach them merely
        // because a login opened the app. A collaborator may adopt one only
        // when every changed OS is independently confirmed in that login's
        // canonical, employee-scoped cloud state as assigned to this RH record.
        if (syncEmployeeId) {
          const allPersistedCommands = await listDbsControlLocalSyncCommands();
          const legacyCandidates = allPersistedCommands.filter((command) =>
            !String(command.ownerUserId ?? "").trim()
            && ["pending", "sending", "error", "conflict"].includes(command.status)
          );
          if (legacyCandidates.length) {
            let canonicalState: Record<string, unknown> | null = null;
            try {
              const latest = await getCloudStateSingleFlight();
              canonicalState = latest?.state && typeof latest.state === "object" && !Array.isArray(latest.state)
                ? latest.state as Record<string, unknown>
                : null;
            } catch (error) {
              logSyncEvent("legacy_queue_identity_read_error", {
                count: legacyCandidates.length,
                message: error instanceof Error ? error.message : "Não foi possível conferir a atribuição canônica das OS antigas.",
              });
            }

            let adoptedCount = 0;
            if (canonicalState) {
              for (const command of legacyCandidates) {
                const lastError = String(command.lastError ?? "");
                const terminalError = /invalid api key|missing supabase environment|unauthorized|forbidden|não autorizado|acesso não autorizado|DBS_OS_[A-Z_]+|DBS_EQUIPMENT_[A-Z_]+|invalid input syntax|violates .* constraint|not-null constraint/i.test(lastError);
                if (command.status === "error" && terminalError) continue;
                if (!canSafelyAdoptDbsControlLegacyCommand(command.changes, canonicalState, syncEmployeeId)) continue;

                // Durable write first: if IndexedDB cannot commit the owner,
                // keep the record unassigned and never send it from this login.
                await putDbsControlLocalSyncCommandDurably({
                  ...command,
                  ownerUserId: syncOwnerUserId,
                  // Permanent conflicts are assigned to the verified owner for
                  // visibility, but never converted into automatic retries.
                  status: command.status === "conflict" ? "conflict" : "pending",
                  nextAttemptAt: command.status === "conflict" ? Number.MAX_SAFE_INTEGER : Date.now(),
                  leaseUntil: null,
                  lastError: command.status === "conflict" ? command.lastError : null,
                  updatedAt: Date.now(),
                });
                adoptedCount += 1;
              }
            }
            if (adoptedCount) {
              logSyncEvent("legacy_queue_command_adopted_by_canonical_assignment", {
                count: adoptedCount,
                employeeId: syncEmployeeId,
              });
            }
          }
        }

        let commands = await recoverExpiredDbsControlLocalSyncCommands(Date.now(), syncOwnerUserId);
        // Reclaim recoverable error records left by older builds. Preserve the
        // payload and request IDs exactly; retrying uses the same idempotency key.
        const recoverableErrors = commands.filter((command) => {
          if (command.status !== "error") return false;
          const lastError = String(command.lastError ?? "");
          // A previous build persisted an empty installation_date as a terminal
          // PostgREST date-cast error. The current equipment writer normalizes
          // that exact empty value to NULL, so replay this same durable command
          // and idempotency key once the corrected build loads. Other SQL/date
          // validation failures remain blocked for explicit review.
          const recoverableEmptyInstallationDateFailure =
            /invalid input syntax for type date: *""/i.test(lastError)
            && Array.isArray(command.changes?.equipamentos)
            && command.changes.equipamentos.length > 0;
          const recoverableEquipmentOsRequiredFailure =
            /DBS_EQUIPMENT_OS_REQUIRED/.test(lastError)
            && hasUnambiguousDbsEquipmentOsReference(command.changes);
          const permanentFailure =
            /invalid api key|missing supabase environment|unauthorized|forbidden|não autorizado|acesso não autorizado|DBS_OS_[A-Z_]+|DBS_EQUIPMENT_[A-Z_]+|invalid input syntax|violates .* constraint|not-null constraint/i.test(lastError);
          return recoverableEmptyInstallationDateFailure || recoverableEquipmentOsRequiredFailure || !permanentFailure;
        });
        for (const command of recoverableErrors) {
          await putDbsControlLocalSyncCommand({
            ...command,
            status: "pending",
            nextAttemptAt: Date.now() + 5000,
            leaseUntil: null,
            lastError: command.lastError ?? "Tentativa recuperada após atualização; intenção preservada.",
            updatedAt: Date.now(),
          });
        }
        if (recoverableErrors.length) {
          commands = await recoverExpiredDbsControlLocalSyncCommands(Date.now(), syncOwnerUserId);
          logSyncEvent("local_sync_errors_recovered", {
            count: recoverableErrors.length,
            equipmentOsRequiredRecovered: recoverableErrors.filter((command) =>
              /DBS_EQUIPMENT_OS_REQUIRED/.test(String(command.lastError ?? ""))
              && hasUnambiguousDbsEquipmentOsReference(command.changes)
            ).length,
          });
        }
        const legacyCommands = commands.filter(isLegacyAutomaticReconcileCommand);
        if (legacyCommands.length > 0) {
          // These commands were generated by the retired cache-reconciliation
          // path. Keep them as evidence, but never replay stale local state
          // into the relational database after an upgrade or hot reload.
          await Promise.all(legacyCommands.map((command) => putDbsControlLocalSyncCommand({
            ...command,
            status: "quarantined",
            nextAttemptAt: Number.MAX_SAFE_INTEGER,
            leaseUntil: null,
            lastError: "Comando legado de reconciliação automática isolado; nenhuma regravação foi executada.",
            updatedAt: Date.now(),
          })));
          commands = await recoverExpiredDbsControlLocalSyncCommands(Date.now(), syncOwnerUserId);
        }
        localSyncCommandsRef.current = new Map(commands.map((command) => [command.id, command]));
        if (!pendingChangesRef.current) promoteNextLocalSyncCommand();
        // Retoma também comandos que já estavam aguardando o próximo backoff
        // antes de um reload. Sem este wake-up, nextAttemptAt futuro ficava
        // estacionado indefinidamente até foco/rede/uma nova edição.
        scheduleNextLocalSyncQueueWake();
      })().catch((error) => {
        // Não manter uma Promise rejeitada/engolida como hidratação concluída:
        // falhas temporárias ao abrir IndexedDB precisam permitir nova leitura.
        localSyncHydrationRef.current = null;
        console.warn("DBS CONTROL: fila local não pôde ser carregada; nova hidratação será tentada.", error);
      });
      return localSyncHydrationRef.current;
    };

    const scheduleLocalSyncRetry = (delayMs = 0) => {
      if (localSyncRetryTimerRef.current) clearTimeout(localSyncRetryTimerRef.current);
      localSyncRetryTimerRef.current = setTimeout(() => {
        localSyncRetryTimerRef.current = null;
        // Releia o IndexedDB no vencimento do backoff, recupere leases órfãos
        // e só então promova a intenção mais antiga. O payload e requestId
        // permanecem inalterados durante toda a recuperação.
        void recoverExpiredDbsControlLocalSyncCommands(Date.now(), syncOwnerUserId)
          .then((commands) => {
            localSyncCommandsRef.current = new Map(commands.map((command) => [command.id, command]));
            if (!pendingChangesRef.current) promoteNextLocalSyncCommand();
            if (pendingChangesRef.current) retryPendingSaveRef.current?.();
            else scheduleNextLocalSyncQueueWake();
          })
          .catch((error) => {
            logSyncEvent("local_sync_wakeup_error", {
              message: error instanceof Error ? error.message : "Falha ao retomar a fila local.",
            });
            scheduleLocalSyncRetry(15000);
          });
      }, Math.max(0, delayMs));
    };

    const scheduleNextLocalSyncQueueWake = () => {
      const now = Date.now();
      const nextWakeAt = [...localSyncCommandsRef.current.values()]
        .filter((command) => command.status === "pending" || command.status === "sending")
        .map((command) => command.status === "sending"
          ? Number(command.leaseUntil ?? now + 15000)
          : Number(command.nextAttemptAt ?? now))
        .filter((value) => Number.isFinite(value) && value > 0)
        .sort((a, b) => a - b)[0];
      if (nextWakeAt !== undefined) {
        scheduleLocalSyncRetry(Math.max(250, nextWakeAt - now));
      }
    };

    const promoteQueuedCommandAfterCommit = () => {
      if (queuedChangesRef.current && queuedBatchIdRef.current) {
        pendingChangesRef.current = queuedChangesRef.current;
        pendingBatchIdRef.current = queuedBatchIdRef.current;
        pendingSaveRequestIdsRef.current = [...queuedRequestIdsRef.current];
        queuedChangesRef.current = null;
        queuedBatchIdRef.current = null;
        queuedRequestIdsRef.current = [];
        return true;
      }
      return promoteNextLocalSyncCommand();
    };

    // Only network and gateway failures enter the backoff queue; permanent
    // business conflicts remain visible for explicit reconciliation.
    const persist = async () => {
      const changes = pendingChangesRef.current;
      if (!changes || saveInFlightRef.current) return;
      const batchId = pendingBatchIdRef.current ?? crypto.randomUUID();
      const requestIds = [...pendingSaveRequestIdsRef.current];
      const previousCommand = localSyncCommandsRef.current.get(batchId);
      const attempt = Number(previousCommand?.attempts ?? 0) + 1;
      // Permanent conflicts/errors are retained durably, but must not keep
      // owning the active writer slot. The queue can continue with unrelated
      // commands while this exact intent remains available for review.
      let releaseLocalSyncQueueSlot = false;
      saveInFlightRef.current = true;
      await persistLocalSyncCommand({
        id: batchId,
        changes,
        requestIds,
        status: "sending",
        attempts: attempt,
        nextAttemptAt: Date.now(),
        leaseUntil: Date.now() + 60_000,
      });

      try {
        if (!cloudReadyRef.current || (typeof navigator !== "undefined" && navigator.onLine === false)) {
          const offline = typeof navigator !== "undefined" && navigator.onLine === false;
          const delay = DBS_CONTROL_SYNC_RETRY_DELAYS_MS[Math.min(retryAttemptRef.current, DBS_CONTROL_SYNC_RETRY_DELAYS_MS.length - 1)];
          if (!offline) retryAttemptRef.current += 1;
          const queued = await persistLocalSyncCommand({
            id: batchId,
            changes,
            requestIds,
            status: "pending",
            attempts: attempt,
            nextAttemptAt: Date.now() + delay,
            lastError: offline
              ? "Sem conexão; intenção gravada no dispositivo e aguardando sincronização."
              : "A conexão com a nuvem ainda não está pronta.",
          });
          await postLocalSyncStatus("pending");
          requestIds.forEach((id) => iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SAVE_ACK",
            requestId: id,
            ok: queued.durable === true,
            queuedLocally: queued.durable === true,
            pendingCount: 1,
            error: queued.durable
              ? undefined
              : "Não foi possível gravar esta OS de forma durável no aparelho. Mantenha a tela aberta, libere espaço ou tente novamente com conexão.",
          }, window.location.origin));
          if (!offline) {
            if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              retryPendingSaveRef.current?.();
            }, delay);
          }
          return;
        }

        const result = await withDbsControlLocalSyncLock(syncOwnerUserId, () => withDbsControlTransientRetry(() =>
          applyDbsControlDelta({ data: { requestId: batchId, changes } }),
        ));
        const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
        const hasConflict = conflicts.length > 0;
        const conflictingChanges = hasConflict
          ? dbsControlSelectConflictingChanges(changes, conflicts)
          : null;
        const committedChanges = hasConflict
          ? dbsControlSubtractChanges(changes, conflictingChanges)
          : changes;
        const autoResolvableConflict = hasConflict && conflicts.every(dbsControlConflictIsAutoResolvable);
        const permanentConflict = conflicts.some(dbsControlConflictIsPermanent);
        const employeeReferenceConflict = conflicts.some((conflict) => dbsControlConflictCode(conflict) === "DBS_OS_EMPLOYEE_NOT_FOUND");
        const signatureRequiredConflict = conflicts.some((conflict) => dbsControlConflictCode(conflict) === "DBS_OS_SIGNATURE_REQUIRED");
        const resultMessage = hasConflict
          ? autoResolvableConflict
            ? null
            : employeeReferenceConflict
              ? "O técnico selecionado não está disponível no cadastro. Atualize a lista de colaboradores e tente novamente."
            : signatureRequiredConflict
              ? "Para concluir esta OS, primeiro registre a assinatura do cliente e confirme o envio para a nuvem."
            : permanentConflict
              ? "A alteração ficou pendente de revisão. Nenhum dado foi descartado e não haverá novas tentativas automáticas."
              : `Conflito de versão em ${result.conflicts.length} OS. Recarregue a tela para reconciliar sem sobrescrever dados.`
          : null;

        // Colaboradores editam somente os campos de execução da OS. Quando uma
        // segunda gravação chega alguns milissegundos depois da primeira, o
        // controle otimista pode devolver DBS_OS_CONFLICT embora a operação
        // ainda esteja aberta e a intenção local continue válida. Nesse caso
        // fazemos um rebase explícito sobre a leitura canônica e reenviamos o
        // mesmo delta como uma nova intenção; não reabrimos OS concluída e não
        // transformamos conflito administrativo em sobrescrita silenciosa.
        const collaboratorVersionConflict = employeeModeRef.current
          && hasConflict
          && conflicts.every((conflict) => dbsControlConflictCode(conflict) === "DBS_OS_CONFLICT");
        if (collaboratorVersionConflict && attempt <= 3) {
          try {
            const latest = await getCloudStateSingleFlight();
            const latestState = latest?.state && typeof latest.state === "object" && !Array.isArray(latest.state)
              ? latest.state as Record<string, unknown>
              : null;
            // A duplicate submit can arrive after the first completion has
            // already committed.  Treat that response as an idempotent
            // acknowledgement, quarantine the original intent for audit and
            // clear the operator banner; never replay data over a signed OS.
            if (latestState && dbsControlConflictAlreadyApplied(latestState, { changes, conflicts })) {
              releaseLocalSyncQueueSlot = true;
              const protectedMessage = "A versão canônica já confirmou esta OS. A intenção repetida foi preservada para auditoria.";
              await persistLocalSyncCommand({
                id: batchId,
                changes,
                requestIds,
                status: "quarantined",
                attempts: attempt,
                nextAttemptAt: Number.MAX_SAFE_INTEGER,
                leaseUntil: null,
                lastError: protectedMessage,
                conflicts,
              });
              pendingChangesRef.current = null;
              pendingBatchIdRef.current = null;
              pendingSaveRequestIdsRef.current = [];
              promoteQueuedCommandAfterCommit();
              retryAttemptRef.current = 0;
              setCloudError(null);
              iframeRef.current?.contentWindow?.postMessage({
                type: "DBS_CONTROL_SYNC_CONFLICT_CLEARED",
                conflicts,
              }, window.location.origin);
              const protectedCompletedOrderIds = [...new Set(conflicts.flatMap((conflict) => {
                if (!dbsControlStateOrderIsCompleted(latestState, conflict)) return [];
                const canonical = dbsControlStateOrderForConflict(latestState, conflict) as any;
                return [canonical?.id, canonical?.protocol, canonical?.protocolo, (conflict as any)?.protocol]
                  .map((value) => String(value ?? "").trim())
                  .filter(Boolean);
              }))];
              requestIds.forEach((id) => iframeRef.current?.contentWindow?.postMessage({
                type: "DBS_CONTROL_SAVE_ACK",
                requestId: id,
                ok: true,
                reconciled: true,
                protected: true,
                protectedCompletedOrderIds,
                updated_at: latest.updated_at ?? null,
                committedChanges,
                appliedOrders: result.appliedOrders ?? [],
                pendingCount: pendingChangesRef.current ? 1 : 0,
              }, window.location.origin));
              logSyncEvent("completed_conflict_quarantined", {
                requestCount: requestIds.length,
                conflicts: conflicts.length,
                completedConfirmed: protectedCompletedOrderIds.length,
              });
              await postLocalSyncStatus("synced");
              return;
            }
            const completedInLatest = conflicts.some((conflict) => dbsControlStateOrderIsCompleted(latestState, conflict));
            const visibleInLatest = conflicts.every((conflict) => Boolean(dbsControlStateOrderForConflict(latestState, conflict)));
            if (latestState && visibleInLatest && !completedInLatest) {
              releaseLocalSyncQueueSlot = true;
              const replayChanges = mergeDbsControlChanges(changes, queuedChangesRef.current ?? {});
              // Preserve the original conflicted intent as an immutable audit
              // record before handing the rebased delta back to the iframe.
              // A page close between rebase and the next save must not erase it.
              await persistLocalSyncCommand({
                id: batchId,
                changes,
                requestIds,
                status: "quarantined",
                attempts: attempt,
                nextAttemptAt: Number.MAX_SAFE_INTEGER,
                leaseUntil: null,
                lastError: "Intenção original preservada em quarentena; uma nova intenção será criada sobre a versão canônica.",
                conflicts,
              });
              pendingChangesRef.current = null;
              pendingBatchIdRef.current = null;
              pendingSaveRequestIdsRef.current = [];
              queuedChangesRef.current = null;
              queuedBatchIdRef.current = null;
              queuedRequestIdsRef.current = [];
              cloudReadyRef.current = true;
              cloudUpdatedAtRef.current = latest.updated_at ?? cloudUpdatedAtRef.current;
              retryAttemptRef.current = 0;
              setCloudError(null);

              // Libera o lock local antes de notificar o iframe. O rebase gera
              // uma nova intenção com a versão canônica; se o lock permanecesse
              // ativo, a nova intenção seria estacionada como uma segunda fila.
              saveInFlightRef.current = false;
              requestIds.forEach((id) => iframeRef.current?.contentWindow?.postMessage({
                type: "DBS_CONTROL_SAVE_ACK",
                requestId: id,
                ok: true,
                reconciled: true,
                updated_at: latest.updated_at ?? null,
                committedChanges: {},
                appliedOrders: [],
                pendingCount: 0,
              }, window.location.origin));
              iframeRef.current?.contentWindow?.postMessage({
                type: "DBS_CONTROL_CONFLICT_RECONCILED",
                state: latestState,
                changes: replayChanges,
                conflicts,
                updated_at: latest.updated_at ?? null,
              }, window.location.origin);
              logSyncEvent("collaborator_conflict_rebased", {
                requestCount: requestIds.length,
                conflicts: conflicts.length,
                previousVersion: conflicts.map((conflict) => Number((conflict as any)?.version ?? 0)).filter(Boolean),
              });
              await postLocalSyncStatus("pending");
              return;
            }
          } catch (rebaseError) {
            logSyncEvent("collaborator_conflict_rebase_error", {
              message: rebaseError instanceof Error ? rebaseError.message : "Falha ao rebasear a intenção do colaborador.",
            });
          }
        }

        if (hasConflict) releaseLocalSyncQueueSlot = true;
        if (hasConflict && !autoResolvableConflict) {
          await persistLocalSyncCommand({
            id: batchId,
            changes: conflictingChanges ?? changes,
            requestIds,
            status: "conflict",
            attempts: attempt,
            nextAttemptAt: Number.MAX_SAFE_INTEGER,
            lastError: resultMessage,
            conflicts,
          });
        } else if (hasConflict && autoResolvableConflict) {
          // A terminal canonical state can make replay unnecessary, but the
          // original request remains available for audit and support.
          await persistLocalSyncCommand({
            id: batchId,
            changes,
            requestIds,
            status: "quarantined",
            attempts: attempt,
            nextAttemptAt: Number.MAX_SAFE_INTEGER,
            leaseUntil: null,
            lastError: "A versão canônica já encerrou esta OS; a intenção repetida foi preservada sem reenvio.",
            conflicts,
          });
        } else {
          await deleteDbsControlLocalSyncCommand(batchId);
          localSyncCommandsRef.current.delete(batchId);
        }

        // A second edit is deliberately kept in a different local command and
        // is promoted only after the first transaction has an ACK.
        pendingChangesRef.current = hasConflict && !autoResolvableConflict ? (conflictingChanges ?? changes) : null;
        pendingBatchIdRef.current = hasConflict && !autoResolvableConflict ? batchId : null;
        pendingSaveRequestIdsRef.current = hasConflict && !autoResolvableConflict ? requestIds : [];
        if (!hasConflict || autoResolvableConflict) {
          promoteQueuedCommandAfterCommit();
        }
        retryAttemptRef.current = 0;
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
        logSyncEvent(hasConflict ? "save_conflict" : "save_applied", {
          requestCount: requestIds.length,
          applied: Number(result.applied ?? 0),
          conflicts: hasConflict ? result.conflicts.length : 0,
          localQueue: true,
        });
        setCloudError(resultMessage);
        const ackUpdatedAt = cloudUpdatedAtRef.current;
        requestIds.forEach((id) => iframeRef.current?.contentWindow?.postMessage({
          type: "DBS_CONTROL_SAVE_ACK",
          requestId: id,
          ok: !hasConflict,
          updated_at: ackUpdatedAt,
          conflicts: result.conflicts ?? [],
          appliedOrders: result.appliedOrders ?? [],
          inventory: result.inventory ?? { parts: [], purchases: [] },
          committedChanges,
          pendingCount: pendingChangesRef.current ? 1 : 0,
          error: resultMessage ?? undefined,
        }, window.location.origin));
        if (hasConflict) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SYNC_CONFLICT",
            conflicts: result.conflicts ?? [],
            changes,
            requestIds,
            permanent: permanentConflict,
            autoResolvable: autoResolvableConflict,
          }, window.location.origin);
        }
        await postLocalSyncStatus(hasConflict && !autoResolvableConflict ? "conflict" : "synced");

        if (!hasConflict || autoResolvableConflict) {
          if (pendingChangesRef.current) scheduleLocalSyncRetry(0);
          void (async () => {
            try {
              const latest = await Promise.race([
                getCloudStateSingleFlight(),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
              ]);
              if (!latest?.state) {
                logSyncEvent("post_save_refresh_timeout");
                return;
              }
              cloudUpdatedAtRef.current = latest.updated_at ?? cloudUpdatedAtRef.current;
              if (!pendingChangesRef.current) {
                iframeRef.current?.contentWindow?.postMessage({
                  type: "DBS_CONTROL_CLOUD_STATE", state: latest.state, baseState: latest.state,
                }, window.location.origin);
              }
              sendDashboardSummary();
            } catch (refreshError) {
              logSyncEvent("post_save_refresh_error", {
                message: refreshError instanceof Error ? refreshError.message : "Falha ao atualizar a leitura após a gravação.",
              });
            }
          })();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Falha ao salvar o DBS CONTROL.";
        // Keep the original intent and idempotency key. Unknown wrapped
        // transport/server errors retry by default; explicit authorization,
        // validation and business conflicts remain visible for review.
        const explicitPermanent = /invalid api key|missing supabase environment|unauthorized|forbidden|não autorizado|acesso não autorizado|DBS_OS_[A-Z_]+|DBS_EQUIPMENT_[A-Z_]+|Colaborador só pode cadastrar equipamento|invalid input syntax|violates .* constraint|not-null constraint/i.test(message);
        const transient = !explicitPermanent || isDbsControlTransientError(err) || /Outra aba está sincronizando/i.test(message);
        // A permanent validation/business error is terminal for this command.
        // Keep it in IndexedDB as "error", release the writer slot, and let
        // independent OS commands continue instead of stalling behind it.
        if (!transient) releaseLocalSyncQueueSlot = true;
        const retryDelay = DBS_CONTROL_SYNC_RETRY_DELAYS_MS[Math.min(retryAttemptRef.current, DBS_CONTROL_SYNC_RETRY_DELAYS_MS.length - 1)];
        if (transient) retryAttemptRef.current += 1;
        const queued = await persistLocalSyncCommand({
          id: batchId,
          changes,
          requestIds,
          status: transient ? "pending" : "error",
          attempts: attempt,
          nextAttemptAt: transient ? Date.now() + retryDelay : Number.MAX_SAFE_INTEGER,
          lastError: message,
        });
        const queuedLocally = transient && queued.durable === true;
        logSyncEvent("save_error", { message, attempt, transient, durableQueue: queued.durable === true, localQueue: true });
        setCloudError(dbsControlUserFacingSyncMessage(err));
        await postLocalSyncStatus(transient && queued.durable ? "pending" : "error");
        requestIds.forEach((id) => iframeRef.current?.contentWindow?.postMessage({
          type: "DBS_CONTROL_SAVE_ACK",
          requestId: id,
          ok: false,
          error: queuedLocally
            ? message
            : (transient ? "A falha de conexão ocorreu, mas a fila local não foi gravada de forma durável. Não feche o aplicativo; reconecte ou tente novamente." : message),
          queuedLocally,
          retryAt: transient ? Date.now() + retryDelay : undefined,
        }, window.location.origin));
        if (transient) {
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            retryPendingSaveRef.current?.();
          }, retryDelay);
        }
      } finally {
        saveInFlightRef.current = false;
        if (releaseLocalSyncQueueSlot && pendingBatchIdRef.current === batchId) {
          pendingChangesRef.current = null;
          pendingBatchIdRef.current = null;
          pendingSaveRequestIdsRef.current = [];
          logSyncEvent("local_sync_terminal_command_isolated", {
            commandId: batchId,
            attempts: attempt,
          });
        }
        // A conflict/error command remains durably stored for review. Once it
        // no longer owns the active slot, continue with the next queued intent.
        // A fresh promotion here is required because earlier promotion attempts
        // can run while saveInFlightRef is still true and therefore do nothing.
        if (!pendingChangesRef.current) {
          promoteQueuedCommandAfterCommit();
          if (pendingChangesRef.current) scheduleLocalSyncRetry(0);
          else scheduleNextLocalSyncQueueWake();
        }
      }
    };

    retryPendingSaveRef.current = (manual = false) => {
      // A command that exhausted the old finite retry window is persisted as
      // `error`.  After a reload there is no in-memory pendingChangesRef, so
      // the old retry button used to do nothing.  Explicit retry now promotes
      // that durable command back into the send pipeline without changing its
      // idempotency key or payload.
      if (manual && !pendingChangesRef.current && localSyncCommandsRef.current.size === 0 && !localSyncHydrationRef.current) {
        void hydrateLocalSyncQueue().then(() => {
          // Do not recurse when the durable store is empty (for example after
          // a clean session or a command already acknowledged in another tab).
          // The old implementation could keep scheduling the same manual
          // retry forever in that case.
          if (localSyncCommandsRef.current.size > 0) retryPendingSaveRef.current?.(true);
        });
        return;
      }
      if (manual && !pendingChangesRef.current) promoteNextLocalSyncCommand(true);
      const activeBatchId = pendingBatchIdRef.current;
      const activeCommand = activeBatchId ? localSyncCommandsRef.current.get(activeBatchId) : null;
      // A permanent conflict must wait for the operator's explicit choice. A
      // focus/online event must never resurrect it as an automatic retry.
      if (activeCommand?.status === "conflict") {
        retryTimerRef.current = null;
        void postLocalSyncStatus("conflict");
        return;
      }
      if (manual) {
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryAttemptRef.current = 0;
        const batchId = pendingBatchIdRef.current;
        if (batchId) {
          void updateDbsControlLocalSyncCommand(batchId, {
            status: "pending",
            nextAttemptAt: Date.now(),
            leaseUntil: null,
            lastError: null,
          });
          const existing = localSyncCommandsRef.current.get(batchId);
          if (existing) localSyncCommandsRef.current.set(batchId, { ...existing, status: "pending", nextAttemptAt: Date.now(), leaseUntil: null, lastError: null });
        }
      }
      retryTimerRef.current = null;
      saveQueueRef.current = saveQueueRef.current.then(persist, persist);
    };


    // Confirmação de entrega é independente do autosave da OS: ela só é enviada
    // depois que o iframe incorporou a versão recebida. Falhas transitórias ficam
    // em memória e tentam novamente; ao reabrir, a hidratação reenvia os recibos.
    type DbsDeliveryAckStage = "received" | "viewed";
    type DbsDeliveryAckItem = {
      stage: DbsDeliveryAckStage;
      workOrderId: string;
      version: number;
      attempts: number;
    };
    let deliveryClientInstanceId: string = crypto.randomUUID();
    const deliveryAckQueue = new Map<string, DbsDeliveryAckItem>();
    const deliveryAckConfirmed = new Map<string, number>();
    let deliveryAckInFlight = false;
    let deliveryAckRetryTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleDeliveryAckFlush = (delayMs = 0) => {
      if (deliveryAckRetryTimer) return;
      deliveryAckRetryTimer = setTimeout(() => {
        deliveryAckRetryTimer = null;
        void flushDeliveryAcks();
      }, Math.max(0, delayMs));
    };
    const flushDeliveryAcks = async () => {
      if (deliveryAckInFlight || !employeeModeRef.current || navigator.onLine === false || !deliveryAckQueue.size) return;
      deliveryAckInFlight = true;
      let retryDelay: number | null = null;
      try {
        const first = deliveryAckQueue.values().next().value as DbsDeliveryAckItem | undefined;
        if (!first) return;
        const batch = [...deliveryAckQueue.values()]
          .filter((item) => item.stage === first.stage)
          .slice(0, 200);
        const response = await withDbsControlTransientRetry(() => recordDbsControlWorkOrderDeliveryReceipts({
          data: {
            stage: first.stage,
            clientInstanceId: deliveryClientInstanceId,
            orders: batch.map((item) => ({ workOrderId: item.workOrderId, version: item.version })),
          },
        }));
        const results = Array.isArray((response as any)?.results) ? (response as any).results : [];
        const resultById = new Map(results.map((item: any) => [String(item?.work_order_id ?? ""), item]));
        for (const item of batch) {
          const key = item.stage + ":" + item.workOrderId;
          const receipt = resultById.get(item.workOrderId) as any;
          const queued = deliveryAckQueue.get(key);
          if (receipt?.ok === true) {
            const acknowledgedVersion = Number(receipt.received_version ?? receipt.requested_version ?? item.version);
            deliveryAckConfirmed.set(key, Math.max(deliveryAckConfirmed.get(key) ?? 0, acknowledgedVersion));
            if (queued && queued.version <= item.version) deliveryAckQueue.delete(key);
            if (receipt.up_to_date === false) {
              logSyncEvent("delivery_receipt_stale_version", {
                stage: item.stage, workOrderId: item.workOrderId,
                receivedVersion: item.version, currentVersion: Number(receipt.current_version ?? 0),
              });
            }
          } else {
            // Rejeições de escopo/atribuição/versão não são falhas de rede.
            // Não repetir cegamente um recibo para uma OS que já não pertence ao login.
            if (queued && queued.version <= item.version) deliveryAckQueue.delete(key);
            logSyncEvent("delivery_receipt_rejected", {
              stage: item.stage, workOrderId: item.workOrderId,
              reason: String(receipt?.reason ?? "ack_missing"),
            });
          }
        }
      } catch (error) {
        const entries = [...deliveryAckQueue.values()];
        entries.forEach((item) => { item.attempts = Math.min(item.attempts + 1, 20); });
        const attempt = Math.max(1, ...entries.map((item) => item.attempts));
        retryDelay = DBS_CONTROL_SYNC_RETRY_DELAYS_MS[Math.min(attempt - 1, DBS_CONTROL_SYNC_RETRY_DELAYS_MS.length - 1)];
        logSyncEvent("delivery_receipt_retry", {
          queued: deliveryAckQueue.size,
          attempt,
          delayMs: retryDelay,
          message: error instanceof Error ? error.message : "Falha ao confirmar recebimento das OS.",
        });
      } finally {
        deliveryAckInFlight = false;
        if (deliveryAckQueue.size) scheduleDeliveryAckFlush(retryDelay ?? 0);
      }
    };
    const enqueueDeliveryAcks = (stage: DbsDeliveryAckStage, rawOrders: unknown) => {
      if (!employeeModeRef.current || !Array.isArray(rawOrders)) return;
      for (const raw of rawOrders.slice(0, 200)) {
        const row = raw as any;
        const workOrderId = String(row?.workOrderId ?? row?.work_order_id ?? row?.id ?? "").trim();
        const version = Number(row?.version);
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workOrderId)
            || !Number.isSafeInteger(version) || version < 1) continue;
        const key = stage + ":" + workOrderId;
        if ((deliveryAckConfirmed.get(key) ?? 0) >= version) continue;
        const existing = deliveryAckQueue.get(key);
        if (!existing || version > existing.version) {
          deliveryAckQueue.set(key, { stage, workOrderId, version, attempts: existing?.attempts ?? 0 });
        }
      }
      if (deliveryAckQueue.size) scheduleDeliveryAckFlush(0);
    };

    const handler = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const msg = event.data || {};
      if (msg.type === "DBS_CONTROL_WORK_ORDERS_RECEIVED" || msg.type === "DBS_CONTROL_WORK_ORDER_VIEWED") {
        if (!employeeModeRef.current) return;
        const stage: DbsDeliveryAckStage = msg.type === "DBS_CONTROL_WORK_ORDER_VIEWED" ? "viewed" : "received";
        const orders = Array.isArray(msg.orders) ? msg.orders : (msg.workOrderId ? [{ id: msg.workOrderId, version: msg.version }] : []);
        enqueueDeliveryAcks(stage, orders);
        return;
      }
      if (msg.type === "DBS_CONTROL_REQUEST_DELIVERY_STATUS") {
        if (employeeModeRef.current) return;
        const workOrderId = String(msg.workOrderId ?? "").trim();
        if (!workOrderId) return;
        try {
          const result = await getDbsControlWorkOrderDeliveryReceiptStatus({ data: { workOrderId } });
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DELIVERY_STATUS_RESULT", workOrderId, ok: true, result,
          }, window.location.origin);
        } catch (error) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DELIVERY_STATUS_RESULT",
            workOrderId,
            ok: false,
            error: error instanceof Error ? error.message : "Não foi possível consultar o recebimento desta OS.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_LIST_ACTIVE_TECHNICIANS") {
        const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_ACTIVE_TECHNICIANS_RESULT",
            requestId,
            ...payload,
          }, window.location.origin);
        };
        try {
          if (employeeModeRef.current) {
            reply({ ok: false, error: "A consulta de técnicos é restrita à administração." });
            return;
          }
          const employees = await listRhPontoEmployees();
          const technicians = (Array.isArray(employees) ? employees : [])
            .filter((employee: any) => employee?.id && employee.is_active !== false)
            .map((employee: any) => {
              const registration = employee.registration_data && typeof employee.registration_data === "object"
                ? employee.registration_data : {};
              return {
                id: String(employee.id),
                employeeId: String(employee.id),
                nome: String(employee.full_name ?? "Colaborador"),
                email: String(registration.email ?? "").trim().toLowerCase(),
                fone: registration.phone || registration.telefone || "",
                telefone: registration.phone || registration.telefone || "",
                posicao: String(registration.position || registration.cargo || "").trim(),
                unit: employee.unit ?? null,
                is_active: true,
              };
            });
          reply({ ok: true, technicians });
        } catch (error) {
          reply({ ok: false, error: error instanceof Error ? error.message : "Não foi possível carregar os técnicos ativos do RH." });
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_GET_TECHNICIAN_LOCATION") {
        const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_TECHNICIAN_LOCATION_RESULT",
            requestId,
            ...payload,
          }, window.location.origin);
        };
        try {
          if (employeeModeRef.current) {
            reply({ ok: false, error: "A consulta de localização dos técnicos é restrita à administração." });
            return;
          }
          const employeeId = String(msg.employeeId ?? "").trim();
          if (!requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(employeeId)) {
            reply({ ok: false, error: "Selecione um técnico com vínculo ativo no RH para consultar o GPS." });
            return;
          }
          const result = await listRhFleetTechnicianLocations({ data: { employee_id: employeeId } });
          if (!result.employee_found) {
            reply({ ok: false, error: "O vínculo deste técnico não foi encontrado como colaborador ativo no RH." });
            return;
          }
          reply({ ok: true, location: result.locations?.[0] ?? null, warning: result.location_unavailable_reason ?? null });
        } catch (error) {
          reply({ ok: false, error: error instanceof Error ? error.message : "Não foi possível consultar a última localização autorizada." });
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_GEOCODE_SITE_ADDRESS") {
        const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SITE_ADDRESS_GEOCODE_RESULT",
            requestId,
            ...payload,
          }, window.location.origin);
        };
        try {
          if (employeeModeRef.current) {
            reply({ ok: false, code: "forbidden", message: "A geocodificação do mapa é restrita à administração." });
            return;
          }
          const address = String(msg.address ?? "").trim();
          if (!requestId || address.length < 5 || address.length > 700) {
            reply({ ok: false, code: "invalid_query", message: "Endereço cadastrado inválido para consulta. O cadastro foi preservado." });
            return;
          }
          const result = await geocodeDbsControlSiteAddress({ data: { address } });
          reply(result);
        } catch (error) {
          reply({
            ok: false,
            code: "provider_unavailable",
            message: error instanceof Error ? error.message : "O serviço de geocodificação não respondeu. O endereço foi preservado.",
          });
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_SAVE_SITE_MAP_COORDINATES") {
        const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SITE_MAP_COORDINATES_RESULT",
            requestId,
            ...payload,
          }, window.location.origin);
        };
        try {
          if (employeeModeRef.current) {
            reply({ ok: false, error: "A atualização das coordenadas dos locais é restrita à administração." });
            return;
          }
          const coordinates = Array.isArray(msg.coordinates) ? msg.coordinates : [];
          const result = await saveDbsControlSiteMapCoordinates({ data: { coordinates } });
          reply({ ok: true, saved: result.saved, skipped: result.skipped });
        } catch (error) {
          reply({ ok: false, error: error instanceof Error ? error.message : "Não foi possível guardar as coordenadas dos endereços." });
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_CREATE_DISPATCH_ROUTE_ORDERS") {
        const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DISPATCH_ROUTE_RESULT",
            requestId,
            ...payload,
          }, window.location.origin);
        };
        try {
          if (employeeModeRef.current) {
            reply({ ok: false, error: "A criação de OS em lote é restrita à administração." });
            return;
          }
          const technicianEmployeeId = String(msg.technicianEmployeeId ?? "").trim();
          const routeDate = String(msg.routeDate ?? "").trim();
          const orders = Array.isArray(msg.orders) ? msg.orders : [];
          const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
          const allowedTypes = new Set([
            "PMOC Preventiva · Mensal",
            "PMOC Preventiva · Trimestral",
            "Manutenção Corretiva",
            "Visita Técnica",
            "Manutenção Preventiva",
            "Instalação / Start-Up",
            "Atendimento Emergencial",
            "Inspeção Técnica",
            "Outro",
          ]);
          if (!requestId || !uuidPattern.test(technicianEmployeeId)
            || !/^\d{4}-\d{2}-\d{2}$/.test(routeDate)
            || !orders.length || orders.length > 50) {
            reply({ ok: false, error: "Rota inválida. Confira o técnico, a data e a quantidade de locais (máximo 50)." });
            return;
          }

          const seenStops = new Set<string>();
          for (const order of orders) {
            const siteId = String(order?.siteId ?? order?.site_id ?? "").trim();
            const clientId = String(order?.clienteId ?? order?.client_id ?? "").trim();
            const assignedId = String(order?.employeeId ?? order?.tecnicoId ?? "").trim();
            const serviceType = String(order?.tipo ?? order?.type ?? "").trim();
            const cause = String(order?.causaSolicitacao ?? "").trim();
            const isPmoc = /pmoc/i.test(serviceType);
            const stopKey = siteId ? "site:" + siteId : "client:" + clientId;
            if (!clientId || !uuidPattern.test(clientId)
              || (siteId && !uuidPattern.test(siteId))
              || assignedId !== technicianEmployeeId
              || !allowedTypes.has(serviceType)
              || (/corretiv|emergencial/i.test(serviceType) && (cause.length < 5 || cause.length > 500))
              || (!/corretiv|emergencial/i.test(serviceType) && cause.length > 500)
              || (isPmoc && String(order?.pmocCompetencia ?? "") !== routeDate.slice(0, 7))
              || (!isPmoc && order?.pmocCompetencia != null)
              || seenStops.has(stopKey)) {
              reply({ ok: false, error: "A rota contém local duplicado ou dados de OS inválidos. Nenhuma OS foi enviada." });
              return;
            }
            seenStops.add(stopKey);
          }

          const technicianCheck = await verifyRhDbsControlTechnician({ data: { employee_id: technicianEmployeeId } });
          if (!technicianCheck.employee_found) {
            reply({ ok: false, error: "O técnico selecionado não está vinculado a um colaborador ativo do RH. Nenhuma OS foi criada." });
            return;
          }
          const before = await getCloudStateSingleFlight();
          const currentOrders = Array.isArray(before?.state?.ordens) ? before.state.ordens : [];
          const terminal = (status: unknown) => /conclu[ií]d|finalizad|encerrad|cancelad|arquivad/i.test(String(status ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
          const typeKey = (value: unknown) => {
            const type = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
            if (/corretiv/.test(type)) return "corretiva";
            if (/emergencial/.test(type)) return "emergencial";
            if (/visita/.test(type)) return "visita";
            if (/inspec/.test(type)) return "inspecao";
            if (/instal|start.?up/.test(type)) return "instalacao";
            if (/pmoc/.test(type)) return "pmoc";
            if (/preventiv/.test(type)) return "preventiva";
            return type.trim();
          };
          const duplicates = orders.filter((requested: any) => currentOrders.some((existing: any) => {
            const existingSiteId = String(existing?.siteId ?? existing?.site_id ?? existing?.localId ?? "").trim();
            const existingClientId = String(existing?.clienteId ?? existing?.client_id ?? "").trim();
            const requestedSiteId = String(requested?.siteId ?? requested?.site_id ?? "").trim();
            const sameLocation = requestedSiteId
              ? existingSiteId === requestedSiteId
              : !existingSiteId && existingClientId === String(requested?.clienteId ?? requested?.client_id ?? "");
            const sameType = typeKey(existing?.tipo ?? existing?.type) === typeKey(requested?.tipo ?? requested?.type);
            return sameLocation && sameType && !terminal(existing?.status)
              && !existing?.excluidaEm && !existing?.deleted_at && !existing?.arquivadaEm;
          }));
          if (duplicates.length) {
            reply({
              ok: false,
              error: "Nenhuma OS foi criada. Já existe atendimento deste mesmo tipo em aberto para: "
                + duplicates.map((order: any) => String(order?.nomeLocal ?? order?.desc ?? order?.siteId ?? order?.clienteId)).join(", ")
                + ". Revise a fila antes de repetir.",
            });
            return;
          }

          const result = await applyDbsControlDelta({
            data: { requestId, changes: { ordens: orders } },
          });
          const cloud = await getCloudStateSingleFlight();
          if (cloud?.state) {
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_CLOUD_STATE",
              state: cloud.state,
              baseState: cloud.state,
            }, window.location.origin);
          }
          sendDashboardSummary();
          reply({
            ok: Boolean(result.ok),
            applied: Number(result.applied ?? 0),
            appliedOrders: Array.isArray(result.appliedOrders) ? result.appliedOrders : [],
            conflicts: Array.isArray(result.conflicts) ? result.conflicts : [],
          });
        } catch (error) {
          console.error("DBS Control dispatch route approval:", error);
          reply({ ok: false, error: error instanceof Error ? error.message : "Não foi possível criar as OS da rota." });
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_OPEN_MAPS") {
        try {
          const requested = new URL(String(msg.url ?? ""));
          const allowedHosts = new Set(["www.google.com", "maps.google.com"]);
          if (requested.protocol !== "https:"
            || !allowedHosts.has(requested.hostname)
            || !(requested.pathname.startsWith("/maps/dir/") || requested.pathname.startsWith("/maps/search/"))) return;
          setMapsLaunchUrl(requested.toString());
        } catch {
          // Ignorar mensagens de navegação malformadas ou fora do domínio permitido.
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_CREATE_ROUTE_ORDERS") {
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_ROUTE_ORDERS_RESULT",
            requestId: String(msg.requestId ?? ""),
            ...payload,
          }, window.location.origin);
        };
        try {
          if (employeeModeRef.current) {
            reply({ ok: false, error: "A aprovação e emissão de rotas são restritas à administração." });
            return;
          }
          const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
          const competence = String(msg.competence ?? "").trim();
          const serviceType = String(msg.serviceType ?? "").trim();
          const cause = String(msg.cause ?? "").trim();
          const allowedTypes = new Set(["PMOC Preventiva · Mensal","PMOC Preventiva · Trimestral","Manutenção Corretiva","Visita Técnica","Manutenção Preventiva","Instalação / Start-Up","Atendimento Emergencial","Inspeção Técnica","Outro"]);
          const isPmocRoute = /pmoc/i.test(serviceType);
          const orders = Array.isArray(msg.orders) ? msg.orders : [];
          if (!requestId || !/^[0-9]{4}-[0-9]{2}$/.test(competence) || !allowedTypes.has(serviceType) || cause.length < 5 || cause.length > 500 || !orders.length || orders.length > 50) {
            reply({ ok: false, error: "Solicitação de rota inválida. Confira o tipo, o motivo e a quantidade de lojas." });
            return;
          }
          const seenSites = new Set<string>();
          for (const order of orders) {
            const siteId = String(order?.siteId ?? order?.site_id ?? "").trim();
            const clientId = String(order?.clienteId ?? order?.client_id ?? "").trim();
            const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
            if (!uuidPattern.test(siteId) || !uuidPattern.test(clientId)
              || String(order?.tipo ?? order?.type ?? "") !== serviceType
              || String(order?.causaSolicitacao ?? "") !== cause
              || (isPmocRoute && String(order?.pmocCompetencia ?? "") !== competence)
              || (!isPmocRoute && order?.pmocCompetencia != null)
              || seenSites.has(siteId)) {
              reply({ ok: false, error: "A rota contém loja duplicada ou dados de atendimento inválidos. Nenhuma OS foi enviada." });
              return;
            }
            seenSites.add(siteId);
          }
          const result = await applyDbsControlDelta({
            data: {
              requestId,
              changes: { ordens: orders },
            },
          });
          const cloud = await getCloudStateSingleFlight();
          if (cloud?.state) {
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_CLOUD_STATE",
              state: cloud.state,
              baseState: cloud.state,
            }, window.location.origin);
          }
          sendDashboardSummary();
          reply({
            ok: Boolean(result.ok),
            applied: Number(result.applied ?? 0),
            appliedOrders: Array.isArray(result.appliedOrders) ? result.appliedOrders : [],
            conflicts: Array.isArray(result.conflicts) ? result.conflicts : [],
          });
        } catch (err) {
          console.error("DBS Control route approval:", err);
          reply({ ok: false, error: err instanceof Error ? err.message : "Não foi possível aprovar a rota." });
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_REQUEST_CATALOG_MASTER_DATA") {
        try {
          const result = await getDbsControlCatalogMasterData();
          let techniciansForManagement: any[] | null = null;
          if (!employeeModeRef.current) {
            const employees = await listRhEmployeeRegistryForManagement();
            techniciansForManagement = (employees ?? []).filter((employee: any) => {
              const registration = employee.registration_data && typeof employee.registration_data === "object"
                ? employee.registration_data as Record<string, unknown> : {};
              // Only active employees and records explicitly archived from DBS CONTROL are manageable here.
              return employee.is_active === true || Boolean(registration.__dbs_control_archived_at);
            }).map((employee: any) => {
              const registration = employee.registration_data && typeof employee.registration_data === "object"
                ? employee.registration_data as Record<string, unknown> : {};
              return {
                id: employee.id,
                employeeId: employee.id,
                employee_id: employee.id,
                full_name: employee.full_name || "Colaborador",
                nome: employee.full_name || "Colaborador",
                email: String(registration.email || "").trim().toLowerCase(),
                fone: String(registration.phone || registration.telefone || ""),
                telefone: String(registration.phone || registration.telefone || ""),
                posicao: String(registration.position || registration.cargo || "Técnico"),
                registration_data: registration,
                is_active: employee.is_active === true,
                status: employee.is_active === true ? "ativo" : "arquivado",
              };
            });
          }
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_CATALOG_MASTER_DATA",
            result: { ...result, techniciansForManagement },
          }, window.location.origin);
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_CATALOG_MASTER_DATA_ERROR",
            error: err instanceof Error ? err.message : "Não foi possível carregar os cadastros de fornecedor e unidade.",
          }, window.location.origin);
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_OPEN_INVENTORY_DRAWER") {
        const drawer = msg.drawer === "request" ? "request" : msg.drawer === "purchase" ? "purchase" : "part";
        if (employeeModeRef.current) {
          // No modo colaborador, somente a solicitação operacional é permitida.
          // O componente usa as validações de RH/OS no servidor e não expõe custos.
          if (drawer === "request") {
            setEmployeeMaterialRequestWorkOrderId(String(msg.workOrderId ?? "").trim());
            setEmployeeMaterialRequestToken((current) => current + 1);
            setEmployeeMaterialRequestOpen(true);
          }
          return;
        }
        // New catalog/stock requests stay in the visible Peças tab. Sending
        // them to the hidden Compras tab made the header action appear to do nothing.
        const section: DbsMaterialsSection = drawer === "purchase" ? "purchases" : "parts";
        const target = mountDbsMaterialsPortal(iframeRef.current, section);
        if (!target) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_MATERIALS_PORTAL_ERROR",
            error: "A tela de materiais não foi encontrada. Atualize o DBS Control e tente novamente.",
          }, window.location.origin);
          return;
        }
        setInventoryPortals((current) => ({
          ...current,
          [section]: {
            target,
            quoteId: "",
            initialRequestType: drawer === "request" ? "new_part" : undefined,
            initialWorkOrderId: String(msg.workOrderId ?? "").trim(),
            requestToken: (current[section]?.requestToken ?? 0) + 1,
          },
        }));
        window.dispatchEvent(new CustomEvent("dbs-inventory-open-drawer", { detail: { drawer } }));
        return;
      }
      if (msg.type === "DBS_CONTROL_OPEN_INVENTORY_FINANCE" || msg.type === "DBS_CONTROL_OPEN_INVENTORY_MODULE") {
        if (employeeModeRef.current) return;
        const section: DbsMaterialsSection = msg.section === "purchases" ? "purchases" : "parts";
        const target = mountDbsMaterialsPortal(iframeRef.current, section);
        if (!target) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_MATERIALS_PORTAL_ERROR",
            error: "A aba de materiais não foi encontrada no DBS CONTROL. Atualize a tela e tente novamente.",
          }, window.location.origin);
          return;
        }
        setInventoryPortals((current) => ({
          ...current,
          [section]: { target, quoteId: String(msg.quoteId || ""), requestToken: (current[section]?.requestToken ?? 0) + 1 },
        }));
        return;
      }
      if (msg.type === "DBS_CONTROL_BACK_TO_MAIN") {
        navigate({ to: "/folha-ponto", replace: true });
        return;
      }
      if (msg.type === "DBS_CONTROL_BACK_TO_ADMIN_MENU") {
        navigate({ to: "/admin", replace: true });
        return;
      }
      if (msg.type === "DBS_CONTROL_LOGOUT") {
        try {
          await supabase.auth.signOut();
        } finally {
          navigate({ to: "/login", replace: true });
        }
        return;
      }
      if (msg.type === "DBS_CONTROL_REFRESH_DASHBOARD_SUMMARY") {
        sendDashboardSummary();
        return;
      }
      if (msg.type === "DBS_CONTROL_UPLOAD_ATTACHMENT") {
        try {
          const attachment = await withDbsControlTransientRetry(() => uploadDbsControlOsAttachment({ data: {
              orderId: String(msg.orderId || ""),
              attachmentType: msg.attachmentType,
              fileName: String(msg.fileName || "evidencia"),
              contentType: String(msg.contentType || ""),
              dataBase64: String(msg.dataBase64 || ""),
              requestId: String(msg.requestId || ""),
            } }));
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_UPLOAD_ATTACHMENT_RESULT", requestId: msg.requestId, ok: true, attachment,
          }, window.location.origin);
        } catch (error) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_UPLOAD_ATTACHMENT_RESULT", requestId: msg.requestId, ok: false,
            error: error instanceof Error ? error.message : "Falha no upload do anexo.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_OS_AUDIT") {
        const requestId = String(msg.requestId || "");
        const workOrderId = String(msg.workOrderId || "");
        try {
          const result = await getDbsControlWorkOrderAudit({ data: { orderId: workOrderId } });
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_OS_AUDIT_RESULT",
            requestId,
            workOrderId,
            ok: true,
            result,
          }, window.location.origin);
        } catch (error) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_OS_AUDIT_RESULT",
            requestId,
            workOrderId,
            ok: false,
            error: error instanceof Error ? error.message : "Não foi possível carregar o histórico oficial desta OS.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_REQUEST_OPERATIONAL_HISTORY") {
        const requestId = String(msg.requestId || "");
        try {
          const result = await getDbsControlOperationalHistory();
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_OPERATIONAL_HISTORY_RESULT", requestId, ok: true, result,
          }, window.location.origin);
        } catch (error) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_OPERATIONAL_HISTORY_RESULT", requestId, ok: false,
            error: error instanceof Error ? error.message : "Não foi possível carregar o histórico operacional.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_REFRESH_OPERATIONAL_STATE") {
        void refreshLatestCloudState(true);
        return;
      }

      if (msg.type === "DBS_CONTROL_DB_AUDIT") {
        try {
          const result = await auditDbsControlDatabase();
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DB_AUDIT_RESULT",
            ok: true,
            result,
          }, window.location.origin);
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DB_AUDIT_RESULT",
            ok: false,
            error: err instanceof Error ? err.message : "Não foi possível auditar a base de produção.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_FIELD_ORDER_DETAILS") {
        try {
          const result = await getFieldControlWorkOrderDetails({ data: { workOrderId: String(msg.workOrderId || "") } });
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_FIELD_ORDER_DETAILS_RESULT",
            ok: true,
            workOrderId: String(msg.workOrderId || ""),
            result,
          }, window.location.origin);
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_FIELD_ORDER_DETAILS_RESULT",
            ok: false,
            workOrderId: String(msg.workOrderId || ""),
            error: err instanceof Error ? err.message : "Não foi possível carregar o histórico FieldControl.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_REFRESH_MASTER_DATA") {
        try {
          const importedState = await getFieldControlImportedState();
          const result = await applyDbsControlDelta({ data: {
            requestId: `fieldcontrol:${Date.now()}`,
            changes: {
              clientes: Array.isArray(importedState.clientes) ? importedState.clientes : [],
              equipamentos: Array.isArray(importedState.equipamentos) ? importedState.equipamentos : [],
              servicos: Array.isArray(importedState.servicos) ? importedState.servicos : [],
              ordens: Array.isArray(importedState.ordens) ? importedState.ordens : [],
            },
          } });
          const cloud = await getCloudStateSingleFlight();
          if (cloud?.state) iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_CLOUD_STATE", state: cloud.state, baseState: cloud.state }, window.location.origin);
          sendDashboardSummary();
          iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_MASTER_REFRESH_RESULT", ok: true, result }, window.location.origin);
        } catch (err) {
          console.error("DBS Control master refresh:", err);
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_MASTER_REFRESH_RESULT",
            ok: false,
            error: err instanceof Error ? err.message : "Falha ao atualizar a base principal.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_READY") {
        iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_PARENT_READY" }, window.location.origin);
        if (readyHydrationInFlightRef.current) return;
        // O iframe pode recarregar sem remontar a rota React. Nesse caso o
        // estado cloudReadyRef continua true, mas o novo documento perdeu o
        // estado em memória. Reenvie a leitura canônica a cada novo READY;
        // não trate o handshake anterior como prova de que este iframe já foi
        // hidratado. Intenções pendentes continuam guardadas na fila durável.
        if (cloudReadyRef.current) {
          try {
            const latest = await getCloudStateSingleFlight();
            const latestState = latest?.state && typeof latest.state === "object" && !Array.isArray(latest.state)
              ? latest.state as Record<string, unknown>
              : null;
            if (!latestState) throw new Error("A base compartilhada não retornou dados para reidratar o login do colaborador.");
            if (employeeModeRef.current) setEmployeeOfflineState(latestState);
            cloudUpdatedAtRef.current = latest?.updated_at ?? cloudUpdatedAtRef.current;
            iframeRef.current?.contentWindow?.postMessage(
              { type: "DBS_CONTROL_CLOUD_STATE", state: latestState, baseState: latestState },
              window.location.origin,
            );
            sendDashboardSummary();
            await postLocalSyncStatus("synced");
            setCloudError(null);
          } catch (refreshError) {
            const message = refreshError instanceof Error ? refreshError.message : "Falha ao reidratar a sessão do colaborador.";
            logSyncEvent("ready_rehydration_error", { message });
            setCloudError(dbsControlUserFacingSyncMessage(refreshError));
          }
          return;
        }
        readyHydrationInFlightRef.current = true;
        sendDashboardSummary();
        try {
          await hydrateLocalSyncQueue();
          const cloud = await getCloudStateSingleFlight();
          const cloudState = cloud?.state && typeof cloud.state === "object" && !Array.isArray(cloud.state)
            ? cloud.state as Record<string, unknown>
            : null;
          const localState = msg.state && typeof msg.state === "object" && !Array.isArray(msg.state)
            ? JSON.parse(JSON.stringify(msg.state)) as Record<string, unknown>
            : null;

          const localHasData = dbsControlStateHasData(localState);
          localRecoveryStateRef.current = localState;
          if (employeeModeRef.current && cloudState) setEmployeeOfflineState(cloudState);
          // Um cache local com dados nunca pode ser promovido a estado compartilhado
          // quando a leitura canônica retorna nula. Isso evita que uma falha de
          // gateway pareça uma base vazia e gere regravações indevidas.
          if (!cloudState && !employeeModeRef.current) {
            if (localHasData && localState) {
              iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_LOCAL_RECOVERY" }, window.location.origin);
              throw new Error(
                "A base compartilhada não retornou dados. A cópia local foi preservada em somente leitura; nenhuma gravação será enviada.",
              );
            }
            const initialState: Record<string, unknown> = {
              tecnicos: [], clientes: [], equipamentos: [], pecas: [],
              servicos: [], compras: [], ordens: [], osHistorico: [],
            };
            cloudReadyRef.current = true;
            cloudUpdatedAtRef.current = null;
            iframeRef.current?.contentWindow?.postMessage(
              { type: "DBS_CONTROL_CLOUD_STATE", state: initialState, baseState: initialState, allowEmptyBaseBootstrap: true },
              "*",
            );
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_SYNC_STATUS",
              status: "synced",
              pendingCount: 0,
              updated_at: null,
            }, window.location.origin);
            await postLocalSyncStatus("synced");
            setCloudError(null);
            return;
          }
          // A sessão de colaborador recebe deliberadamente um subconjunto da base (somente OS e cadastros vinculados).
          // A leitura remota continua sendo a única fonte de verdade para a hidratação.
          if (cloudState) {
            // Uma cópia local maior ou mais recente nunca vira uma intenção de
            // escrita implícita. Ela permanece preservada para auditoria.
            const reconciledInitialState = cloudState;
            if (!employeeModeRef.current && localHasData && dbsControlStateIsSmallerThan(localState, cloudState)) {
              console.warn("DBS Control: snapshot remoto menor; cópia local preservada somente para auditoria.");
            }
            cloudReadyRef.current = true;
            cloudUpdatedAtRef.current = cloud?.updated_at ?? null;
            iframeRef.current?.contentWindow?.postMessage(
              { type: "DBS_CONTROL_CLOUD_STATE", state: reconciledInitialState, baseState: cloudState },
              "*",
            );
            // Remove o estado inicial "aguardando" assim que a leitura autoritativa da nuvem termina.
            await postLocalSyncStatus("synced");
            // Uma sessão pode ter acumulado mais de um conflito antigo (por
            // exemplo, vários autosaves da mesma OS durante uma queda). O
            // código anterior examinava somente o primeiro comando e deixava
            // os demais mantendo o banner de sincronização para sempre. Cada
            // intenção é preservada como quarentena, mas todas as que já foram
            // refletidas na versão canônica precisam sair da fila ativa na
            // mesma hidratação.
            const autoQuarantineMessage = "Conflito antigo encerrado pela versão canônica. A intenção original foi preservada para auditoria; nenhuma alteração foi reaplicada.";
            const persistedConflictCommands = [...localSyncCommandsRef.current.values()]
              .filter((command) => command.conflicts?.length && (
                command.status === "conflict"
                || (command.status === "quarantined" && command.lastError === autoQuarantineMessage)
              ));
            const staleConflictCommands = persistedConflictCommands
              .filter((command) => dbsControlConflictAlreadyApplied(cloudState, command));
            // The previous rule treated an equal status as proof that the whole
            // delta was applied. Re-open only old auto-quarantines whose active
            // OS still has execution checklist differences.
            const previouslyAutoQuarantined = persistedConflictCommands
              .filter((command) => command.status === "quarantined" && command.lastError === autoQuarantineMessage);
            const reopenForReview = previouslyAutoQuarantined.filter((command) =>
              !dbsControlConflictAlreadyApplied(cloudState, command)
              && command.conflicts?.every((conflict) => {
                const order = dbsControlStateOrderForConflict(cloudState, conflict);
                return Boolean(order)
                  && !dbsControlStateOrderIsCompleted(cloudState, conflict)
                  && !dbsControlStateOrderIsDeleted(cloudState, conflict)
                  && !dbsControlStateOrderIsCancelled(cloudState, conflict);
              })
            );
            for (const unresolvedCommand of reopenForReview) {
              const reviewMessage = "Conflito reaberto para revisão: o status coincide, mas o checklist técnico ainda diverge da versão canônica.";
              await persistLocalSyncCommand({
                id: unresolvedCommand.id,
                changes: unresolvedCommand.changes,
                requestIds: unresolvedCommand.requestIds,
                status: "conflict",
                attempts: unresolvedCommand.attempts,
                nextAttemptAt: Number.MAX_SAFE_INTEGER,
                leaseUntil: null,
                lastError: reviewMessage,
                conflicts: unresolvedCommand.conflicts,
              });
              const reopenedCommand = localSyncCommandsRef.current.get(unresolvedCommand.id);
              if (reopenedCommand) {
                localSyncCommandsRef.current.set(unresolvedCommand.id, {
                  ...reopenedCommand,
                  status: "conflict",
                  nextAttemptAt: Number.MAX_SAFE_INTEGER,
                  leaseUntil: null,
                  lastError: reviewMessage,
                });
              }
              logSyncEvent("stale_conflict_reopened_for_review", {
                commandId: unresolvedCommand.id,
                conflicts: unresolvedCommand.conflicts?.length ?? 0,
                reason: "canonical_checklist_differs",
              });
            }
            if (staleConflictCommands.length > 0) {
              const quarantineMessage = autoQuarantineMessage;
              for (const staleCommand of staleConflictCommands) {
                await persistLocalSyncCommand({
                  id: staleCommand.id,
                  changes: staleCommand.changes,
                  requestIds: staleCommand.requestIds,
                  status: "quarantined",
                  attempts: staleCommand.attempts,
                  nextAttemptAt: Number.MAX_SAFE_INTEGER,
                  leaseUntil: null,
                  lastError: quarantineMessage,
                  conflicts: staleCommand.conflicts,
                });
                const quarantinedCommand = localSyncCommandsRef.current.get(staleCommand.id);
                if (quarantinedCommand) {
                  localSyncCommandsRef.current.set(staleCommand.id, {
                    ...quarantinedCommand,
                    status: "quarantined",
                    nextAttemptAt: Number.MAX_SAFE_INTEGER,
                    leaseUntil: null,
                    lastError: quarantineMessage,
                  });
                }
                if (pendingBatchIdRef.current === staleCommand.id) {
                  pendingBatchIdRef.current = null;
                  pendingChangesRef.current = null;
                  pendingSaveRequestIdsRef.current = [];
                }
                iframeRef.current?.contentWindow?.postMessage({
                  type: "DBS_CONTROL_SYNC_CONFLICT_CLEARED",
                  conflicts: staleCommand.conflicts,
                }, window.location.origin);
                logSyncEvent("stale_conflict_quarantined", {
                  commandId: staleCommand.id,
                  conflicts: staleCommand.conflicts?.length ?? 0,
                  reason: "canonical_version_already_applied",
                });
              }
              setCloudError(null);
              await postLocalSyncStatus("synced");
            }
            const staleConflictIds = new Set(staleConflictCommands.map((command) => command.id));
            const restoredCommand = (pendingBatchIdRef.current
              ? localSyncCommandsRef.current.get(pendingBatchIdRef.current)
              : null)
              ?? [...localSyncCommandsRef.current.values()].find((command) => command.status === "conflict" && command.conflicts?.length && !staleConflictIds.has(command.id))
              ?? null;
            if (restoredCommand?.status === "conflict" && restoredCommand.conflicts?.length) {
              const conflictAlreadyApplied = dbsControlConflictAlreadyApplied(cloudState, restoredCommand);
              if (conflictAlreadyApplied) {
                const quarantineMessage = autoQuarantineMessage;
                await persistLocalSyncCommand({
                  id: restoredCommand.id,
                  changes: restoredCommand.changes,
                  requestIds: restoredCommand.requestIds,
                  status: "quarantined",
                  attempts: restoredCommand.attempts,
                  nextAttemptAt: Number.MAX_SAFE_INTEGER,
                  leaseUntil: null,
                  lastError: quarantineMessage,
                  conflicts: restoredCommand.conflicts,
                });
                const quarantinedCommand = localSyncCommandsRef.current.get(restoredCommand.id);
                if (quarantinedCommand) {
                  localSyncCommandsRef.current.set(restoredCommand.id, {
                    ...quarantinedCommand,
                    status: "quarantined",
                    nextAttemptAt: Number.MAX_SAFE_INTEGER,
                    leaseUntil: null,
                    lastError: quarantineMessage,
                  });
                }
                if (pendingBatchIdRef.current === restoredCommand.id) {
                  pendingBatchIdRef.current = null;
                  pendingChangesRef.current = null;
                  pendingSaveRequestIdsRef.current = [];
                }
                setCloudError(null);
                // Remove a banner left by the previous browser session without
                // invoking the normal dismiss flow, which could accidentally
                // target a different command arriving concurrently.
                iframeRef.current?.contentWindow?.postMessage({
                  type: "DBS_CONTROL_SYNC_CONFLICT_CLEARED",
                  conflicts: restoredCommand.conflicts,
                }, window.location.origin);
                logSyncEvent("stale_conflict_quarantined", {
                  commandId: restoredCommand.id,
                  conflicts: restoredCommand.conflicts.length,
                  reason: "canonical_version_already_applied",
                });
                await postLocalSyncStatus("synced");
              } else {
                const canRebaseCollaboratorCommand = employeeModeRef.current
                  && restoredCommand.conflicts.every((conflict) => dbsControlConflictCode(conflict) === "DBS_OS_CONFLICT")
                  && restoredCommand.conflicts.every((conflict) => Boolean(dbsControlStateOrderForConflict(cloudState, conflict)))
                  && !restoredCommand.conflicts.some((conflict) =>
                    dbsControlStateOrderIsCompleted(cloudState, conflict)
                    || dbsControlStateOrderIsDeleted(cloudState, conflict)
                    || dbsControlStateOrderIsCancelled(cloudState, conflict)
                  );
                if (canRebaseCollaboratorCommand) {
                  // Preserve o payload original em quarentena antes do rebase.
                  // O iframe cria uma nova intenção usando a versão canônica; a
                  // tentativa anterior nunca é apagada nem volta a ser enviada.
                  await persistLocalSyncCommand({
                    id: restoredCommand.id,
                    changes: restoredCommand.changes,
                    requestIds: restoredCommand.requestIds,
                    status: "quarantined",
                    attempts: restoredCommand.attempts,
                    nextAttemptAt: Number.MAX_SAFE_INTEGER,
                    leaseUntil: null,
                    lastError: "Conflito preservado em quarentena antes do rebase sobre a versão canônica.",
                    conflicts: restoredCommand.conflicts,
                  });
                  if (pendingBatchIdRef.current === restoredCommand.id) {
                    pendingBatchIdRef.current = null;
                    pendingChangesRef.current = null;
                    pendingSaveRequestIdsRef.current = [];
                  }
                  iframeRef.current?.contentWindow?.postMessage({
                    type: "DBS_CONTROL_CONFLICT_RECONCILED",
                    state: cloudState,
                    changes: restoredCommand.changes,
                    conflicts: restoredCommand.conflicts,
                    updated_at: cloud?.updated_at ?? null,
                  }, window.location.origin);
                  await postLocalSyncStatus("pending");
                } else {
                  iframeRef.current?.contentWindow?.postMessage({
                    type: "DBS_CONTROL_SYNC_CONFLICT",
                    conflicts: restoredCommand.conflicts,
                    changes: restoredCommand.changes,
                    requestIds: restoredCommand.requestIds,
                    permanent: true,
                  }, window.location.origin);
                }
              }
            } else if (restoredCommand?.status === "pending" || restoredCommand?.status === "sending") {
              scheduleLocalSyncRetry(0);
            }
          } else {
            // A recuperação local é explicitamente somente leitura e nunca é enviada à nuvem.
            iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_LOCAL_RECOVERY" }, window.location.origin);
            throw new Error(
              localState
                ? "AMBIENTE DESCONECTADO / VERIFIQUE AS VARIÁVEIS DE AMBIENTE: a base compartilhada não retornou um snapshot. A cópia local foi preservada em somente leitura; nenhuma gravação será enviada."
                : "AMBIENTE DESCONECTADO / VERIFIQUE AS VARIÁVEIS DE AMBIENTE: o DBS CONTROL não conseguiu estabelecer conexão com a base compartilhada.",
            );
          }

          setCloudError(null);
        } catch (err) {
          console.error("DBS Control cloud load:", err);
          const message = dbsControlUserFacingSyncMessage(err);
          setCloudError(message);
          iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_LOCAL_RECOVERY" }, window.location.origin);
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SYNC_STATUS",
            status: "error",
            pendingCount: 0,
            error: message,
          }, window.location.origin);
          await postLocalSyncStatus("error");
        } finally {
          readyHydrationInFlightRef.current = false;
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_REGISTER_TECHNICIAN") {
        try {
          const name = String(msg.name || "").trim();
          const email = String(msg.email || "").trim().toLowerCase();
          const password = String(msg.password || "");
          const position = String(msg.position || "").trim();
          const phone = String(msg.phone || "").trim();
          if (!name || !email || !password) throw new Error("Nome, e-mail e senha são obrigatórios.");

          const registry = await listRhEmployeeRegistry();
          const existing = (registry as any[]).find((employee) =>
            String(employee.access?.user?.email || "").toLowerCase() === email ||
            String(employee.registration_data?.email || "").toLowerCase() === email
          );

          let employeeId = existing?.id;
          if (!employeeId) {
            const created = await saveRhEmployeeRecord({
              data: {
                full_name: name,
                unit: "Não informado",
                registration_data: { email, phone, position, source: "DBS_CONTROL" },
              },
            } as any);
            employeeId = created.id;
          }

          let linked = (registry as any[]).find((employee) =>
            String(employee.access?.user?.email || "").toLowerCase() === email
          )?.access?.user;

          if (!linked) {
            const collaborators = await listRhCollaboratorUsers();
            linked = (collaborators as any[]).find((user) =>
              String(user.email || "").toLowerCase() === email
            );
          }

          if (!linked) {
            await createClientUser({
              data: {
                full_name: name,
                email,
                role_key: "COLABORADOR",
                password,
              },
            } as any);
          }

          await saveRhEmployeeAccess({
            data: {
              employee_id: employeeId,
              enabled: true,
              login_identifier: email,
              dbs_control_enabled: true,
            },
          } as any);

          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_CONTROL_TECHNICIAN_SYNCED", ok: true, email, employee_id: employeeId, name, position, phone },
            "*",
          );
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_CONTROL_TECHNICIAN_SYNCED", ok: false, error: err instanceof Error ? err.message : "Falha ao criar acesso." },
            "*",
          );
        }
        return;
      }

      if ([
        "DBS_CONTROL_UPDATE_TECHNICIAN",
        "DBS_CONTROL_ARCHIVE_TECHNICIAN",
        "DBS_CONTROL_DELETE_TECHNICIAN",
        "DBS_CONTROL_RESTORE_TECHNICIAN",
      ].includes(String(msg.type))) {
        const action = String(msg.type).replace("DBS_CONTROL_", "").replace("_TECHNICIAN", "").toLowerCase();
        const employeeId = String(msg.employee_id || "").trim();
        try {
          if (!employeeId) throw new Error("Técnico inválido.");
          let result: any;
          if (msg.type === "DBS_CONTROL_UPDATE_TECHNICIAN") {
            result = await updateDbsControlTechnician({
              data: {
                employee_id: employeeId,
                full_name: String(msg.name || ""),
                email: String(msg.email || ""),
                position: String(msg.position || ""),
                phone: String(msg.phone || ""),
                password: msg.password ? String(msg.password) : null,
              },
            } as any);
          } else if (msg.type === "DBS_CONTROL_ARCHIVE_TECHNICIAN") {
            result = await archiveDbsControlTechnician({
              data: { employee_id: employeeId, confirmation: "ARQUIVAR TECNICO" },
            } as any);
          } else if (msg.type === "DBS_CONTROL_DELETE_TECHNICIAN") {
            result = await deleteDbsControlTechnician({
              data: { employee_id: employeeId, confirmation: "EXCLUIR TECNICO" },
            } as any);
          } else {
            result = await restoreDbsControlTechnician({
              data: { employee_id: employeeId, confirmation: "RESTAURAR TECNICO" },
            } as any);
          }
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_TECHNICIAN_MUTATED",
            ok: true,
            action,
            employee_id: employeeId,
            technician: result,
          }, window.location.origin);
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_TECHNICIAN_MUTATED",
            ok: false,
            action,
            employee_id: employeeId,
            error: err instanceof Error ? err.message : "Não foi possível atualizar o técnico.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_FIELDCONTROL") {
        try {
          const action = String(msg.action || "");
          if (action === "status") {
            const result = await getFieldControlIntegrationStatus();
            iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_FIELDCONTROL_RESULT", action, ok: true, result }, window.location.origin);
          } else if (action === "save_key") {
            const apiKey = String(msg.apiKey || "").trim();
            await saveFieldControlApiKey({ data: { apiKey } });
            const result = await testFieldControlConnection();
            iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_FIELDCONTROL_RESULT", action, ok: true, result: { saved: true, test: result } }, window.location.origin);
          } else if (action === "test") {
            const result = await testFieldControlConnection();
            iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_FIELDCONTROL_RESULT", action, ok: true, result }, window.location.origin);
          } else if (action === "sync_preview" || action === "sync_apply") {
            const result = await syncFieldControl({ data: { mode: action === "sync_apply" ? "apply" : "preview" } });
            if (action === "sync_apply" && result?.ok && (result as any)?.status !== "error") {
              const importedState = await getFieldControlImportedState();
              await applyDbsControlDelta({ data: {
                requestId: `fieldcontrol:${Date.now()}`,
                changes: {
                  clientes: Array.isArray(importedState.clientes) ? importedState.clientes : [],
                  equipamentos: Array.isArray(importedState.equipamentos) ? importedState.equipamentos : [],
                  servicos: Array.isArray(importedState.servicos) ? importedState.servicos : [],
                  ordens: Array.isArray(importedState.ordens) ? importedState.ordens : [],
                },
              } });
              const cloud = await getCloudStateSingleFlight();
              if (cloud?.state) iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_CLOUD_STATE", state: cloud.state, baseState: cloud.state }, window.location.origin);
              result.summary = { ...result.summary, visible_in_dbs_control: true };
            }
            iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_FIELDCONTROL_RESULT", action, ok: true, result }, window.location.origin);
          } else {
            throw new Error("Ação FieldControl desconhecida.");
          }
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_FIELDCONTROL_RESULT",
            action: String(msg.action || ""),
            ok: false,
            error: err instanceof Error ? err.message : "Falha na integração FieldControl.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_OPEN_RH_EMPLOYEE") {
        const employeeId = String(msg.employee_id || "").trim();
        if (employeeId) {
          sessionStorage.setItem("DBS_RH_OPEN_EMPLOYEE", employeeId);
          await navigate({ to: "/admin/rh-dashboard", replace: true });
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_SAVE_QUOTE") {
        const requestId = String(msg.requestId || "").slice(0, 160);
        try {
          if (!requestId || !msg.quote || typeof msg.quote !== "object" || Array.isArray(msg.quote)) {
            throw new Error("Dados da proposta inválidos.");
          }
          const { data, error } = await (supabase as any).rpc("dbs_control_save_quote", {
            p_quote: msg.quote,
          });
          if (error) throw error;
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_QUOTE_SAVED",
            requestId,
            ok: true,
            result: data,
          }, window.location.origin);
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_QUOTE_SAVED",
            requestId,
            ok: false,
            error: err instanceof Error
            ? err.message
            : err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string"
              ? [
                  (err as { message: string }).message,
                  typeof (err as { details?: unknown }).details === "string" ? (err as { details: string }).details : "",
                  typeof (err as { hint?: unknown }).hint === "string" ? (err as { hint: string }).hint : "",
                ].filter(Boolean).join(" · ")
              : "Não foi possível salvar a proposta relacional.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_APPROVE_QUOTE") {
        const requestId = String(msg.requestId || "").slice(0, 160);
        const quoteNumber = String(msg.quoteNumber || "").trim().slice(0, 80);
        try {
          if (!requestId || !quoteNumber) throw new Error("Número do orçamento inválido.");
          const { data, error } = await (supabase as any).rpc("dbs_control_approve_quote_by_number", {
            p_quote_number: quoteNumber,
            p_idempotency_key: "quote-ui:" + requestId,
          });
          if (error) throw error;
          // Recarrega a OS UUID criada na mesma transação para que ela apareça
          // imediatamente na lista operacional e possa receber técnico.
          try {
            const cloud = await getCloudStateSingleFlight();
            if (cloud?.state) {
              iframeRef.current?.contentWindow?.postMessage({
                type: "DBS_CONTROL_CLOUD_STATE",
                state: cloud.state,
                baseState: cloud.state,
              }, window.location.origin);
            }
          } catch (refreshError) {
            logSyncEvent("quote_os_cloud_refresh_error", {
              requestId,
              message: refreshError instanceof Error ? refreshError.message : "Falha ao atualizar a OS convertida.",
            });
          }
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_QUOTE_APPROVAL_RESULT",
            requestId,
            ok: true,
            result: data,
          }, window.location.origin);
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_QUOTE_APPROVAL_RESULT",
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : "Não foi possível aprovar o orçamento.",
          }, window.location.origin);
        }
        return;
      }

      if ([
        "DBS_CONTROL_FIELD_INVENTORY_LOAD",
        "DBS_CONTROL_FIELD_CAR_STOCK_CONSUME",
        "DBS_CONTROL_FIELD_GAS_USE",
      ].includes(String(msg.type))) {
        const requestId = String(msg.requestId || "").slice(0, 160);
        const workOrderId = String(msg.workOrderId || "");
        const validUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const reply = (type: string, payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({ type, requestId, ...payload }, window.location.origin);
        };
        try {
          if (!requestId || !validUuid.test(workOrderId)) throw new Error("Identificador relacional da OS inválido.");
          if (msg.type === "DBS_CONTROL_FIELD_INVENTORY_LOAD") {
            const [car, gas] = await Promise.all([
              (supabase as any).rpc("dbs_control_list_my_car_stock", { p_work_order_id: workOrderId }),
              (supabase as any).rpc("dbs_control_list_my_gas_cylinders", { p_work_order_id: workOrderId }),
            ]);
            if (car.error) throw car.error;
            if (gas.error) throw gas.error;
            reply("DBS_CONTROL_FIELD_CAR_STOCK_RESULT", { ok: true, items: Array.isArray(car.data) ? car.data : [] });
            reply("DBS_CONTROL_FIELD_GAS_RESULT", { ok: true, cylinders: Array.isArray(gas.data) ? gas.data : [] });
          } else if (msg.type === "DBS_CONTROL_FIELD_CAR_STOCK_CONSUME") {
            const carStockId = String(msg.carStockId || "");
            const quantity = Number(msg.quantity);
            if (!validUuid.test(carStockId) || !Number.isFinite(quantity) || quantity <= 0) throw new Error("Peça ou quantidade inválida.");
            const { data, error } = await (supabase as any).rpc("dbs_control_consume_car_stock_item", {
              p_work_order_id: workOrderId,
              p_car_stock_id: carStockId,
              p_quantity: quantity,
              p_idempotency_key: "field-ui:" + requestId,
            });
            if (error) throw error;
            reply("DBS_CONTROL_FIELD_CAR_STOCK_CONSUME_RESULT", { ok: true, result: data });
          } else {
            const cylinderId = String(msg.cylinderId || "");
            if (!validUuid.test(cylinderId)) throw new Error("Botija inválida.");
            const grossBefore = Number(msg.grossWeightBeforeKg);
            const grossAfter = Number(msg.grossWeightAfterKg);
            if (!Number.isFinite(grossBefore) || !Number.isFinite(grossAfter) || grossBefore <= grossAfter || grossAfter < 0) {
              throw new Error("Informe a pesagem bruta antes e depois da aplicação; o peso final deve ser menor.");
            }
            const { data, error } = await (supabase as any).rpc("dbs_control_register_gas_usage_weighted", {
              p_work_order_id: workOrderId,
              p_cylinder_id: cylinderId,
              p_equipment_reference: String(msg.equipmentReference || "").slice(0, 180),
              p_application_note: String(msg.applicationNote || "").slice(0, 500),
              p_gross_weight_before_kg: grossBefore,
              p_gross_weight_after_kg: grossAfter,
              p_idempotency_key: "field-ui:" + requestId,
            });
            if (error) throw error;
            reply("DBS_CONTROL_FIELD_GAS_USE_RESULT", { ok: true, result: data });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : "Não foi possível concluir a operação de campo.";
          const responseType = msg.type === "DBS_CONTROL_FIELD_INVENTORY_LOAD"
            ? "DBS_CONTROL_FIELD_INVENTORY_ERROR"
            : msg.type === "DBS_CONTROL_FIELD_CAR_STOCK_CONSUME"
              ? "DBS_CONTROL_FIELD_CAR_STOCK_CONSUME_RESULT"
              : "DBS_CONTROL_FIELD_GAS_USE_RESULT";
          reply(responseType, { ok: false, error: message });
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_QUOTE_ITEMS" || msg.type === "DBS_CONTROL_CONFIRM_QUOTE_INSTALLATION") {
        const requestId = String(msg.requestId || "").slice(0, 160);
        const workOrderId = String(msg.workOrderId || "");
        try {
          if (!requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workOrderId)) {
            throw new Error("Identificador relacional da OS inválido.");
          }
          if (msg.type === "DBS_CONTROL_QUOTE_ITEMS") {
            const { data, error } = await (supabase as any).rpc("dbs_control_list_work_order_quote_items", {
              p_work_order_id: workOrderId,
            });
            if (error) throw error;
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_QUOTE_ITEMS_RESULT",
              requestId,
              ok: true,
              items: Array.isArray(data) ? data : [],
            }, window.location.origin);
          } else {
            const { data, error } = await (supabase as any).rpc("dbs_control_confirm_quote_installation", {
              p_work_order_id: workOrderId,
              p_idempotency_key: "ui:" + requestId,
            });
            if (error) throw error;
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_QUOTE_INSTALLATION_RESULT",
              requestId,
              ok: true,
              result: data,
            }, window.location.origin);
          }
        } catch (err) {
          iframeRef.current?.contentWindow?.postMessage({
            type: msg.type === "DBS_CONTROL_QUOTE_ITEMS"
              ? "DBS_CONTROL_QUOTE_ITEMS_RESULT"
              : "DBS_CONTROL_QUOTE_INSTALLATION_RESULT",
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : "Não foi possível concluir a operação dos itens previstos.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_DELETE_WORK_ORDER") {
        const requestId = typeof msg.requestId === "string" ? msg.requestId : crypto.randomUUID();
        try {
          const result = await withDbsControlTransientRetry(() => deleteDbsControlWorkOrder({
            data: {
              requestId,
              workOrderId: String(msg.workOrderId || ""),
              protocol: String(msg.protocol || ""),
            },
          }));
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DELETE_WORK_ORDER_ACK",
            requestId,
            ok: true,
            result,
          }, window.location.origin);

          // O soft delete já foi confirmado pelo RPC transacional. A atualização
          // visual da nuvem é uma etapa posterior e não deve transformar uma
          // exclusão concluída em erro para o usuário.
          try {
            const cloud = await getCloudStateSingleFlight();
            if (cloud?.state) {
              iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_CLOUD_STATE", state: cloud.state, baseState: cloud.state }, window.location.origin);
            }
            sendDashboardSummary();
          } catch (refreshError) {
            logSyncEvent("delete_cloud_refresh_error", {
              requestId,
              message: refreshError instanceof Error ? refreshError.message : "Falha ao atualizar a visão após a exclusão.",
            });
          }
        } catch (err) {
          // Exclusão é uma intenção isolada. Não abrir o banner de conflito do
          // autosave e não pedir reconciliação: o iframe fará rollback local.
          logSyncEvent("delete_error", {
            requestId,
            message: err instanceof Error ? err.message : "Falha ao excluir a OS.",
          });
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_DELETE_WORK_ORDER_ACK",
            requestId,
            ok: false,
            error: "Não foi possível excluir a OS agora. Nenhum dado foi perdido; tente novamente.",
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_RECONCILE_CONFLICT") {
        const conflictCommand = [...localSyncCommandsRef.current.values()]
          .find((command) => command.status === "conflict" && command.conflicts?.length);
        const draftBatchId = pendingBatchIdRef.current ?? conflictCommand?.id ?? null;
        let draftChanges = pendingChangesRef.current ?? conflictCommand?.changes ?? null;
        let duplicateAlreadyCreated = false;
        try {
          const latest = await getCloudStateSingleFlight();
          if (!latest?.state || typeof latest.state !== "object") {
            throw new Error("A versão mais recente da OS não está disponível para reconciliação.");
          }
          // Do not replay a CREATE rejected as duplicate when the exact OS is
          // already canonical. Match client, description and (when available)
          // assigned technician; preserve the original local payload in quarantine.
          const conflictItems = Array.isArray(msg.conflicts) ? msg.conflicts : [];
          const duplicateProtocolConflicts = conflictItems.filter((item: any) => {
            const code = dbsControlConflictCode(item);
            const message = String(item?.message ?? item?.error_message ?? "").trim().toLocaleLowerCase("pt-BR");
            return code === "DBS_OS_PROTOCOL_EXISTS"
              || /já existe uma os com este protocolo|protocolo.*já (está )?em uso|duplicate.*protocol/.test(message);
          });
          const localOrders = Array.isArray(draftChanges?.ordens) ? draftChanges.ordens : [];
          const canonicalOrders = Array.isArray((latest.state as any).ordens) ? (latest.state as any).ordens : [];
          const normalizeMatchValue = (value: unknown) => String(value ?? "")
            .trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
          if (duplicateProtocolConflicts.length && localOrders.length && duplicateProtocolConflicts.every((conflict: any) => {
            const local = localOrders.find((order: any) => {
              const conflictIdentity = normalizeMatchValue(conflict?.protocol ?? conflict?.work_order_id ?? conflict?.id);
              return [order?.id, order?.protocolo, order?.protocol, order?.numero]
                .some((value) => normalizeMatchValue(value) === conflictIdentity);
            });
            if (!local) return false;
            const clientId = normalizeMatchValue(local?.clienteId ?? local?.client_id ?? local?.clientId);
            const description = normalizeMatchValue(local?.descricao ?? local?.description ?? local?.servico);
            const employeeId = normalizeMatchValue(local?.employeeId ?? local?.employee_id ?? local?.assignedEmployeeId ?? local?.assigned_employee_id);
            if (!clientId || !description) return false;
            const matches = canonicalOrders.filter((order: any) => {
              const sameClient = normalizeMatchValue(order?.clienteId ?? order?.client_id ?? order?.clientId) === clientId;
              const sameDescription = normalizeMatchValue(order?.descricao ?? order?.description ?? order?.servico) === description;
              const canonicalEmployee = normalizeMatchValue(order?.employeeId ?? order?.employee_id ?? order?.assignedEmployeeId ?? order?.assigned_employee_id);
              return sameClient && sameDescription && (!employeeId || !canonicalEmployee || canonicalEmployee === employeeId);
            });
            return matches.length === 1;
          })) {
            duplicateAlreadyCreated = true;
            draftChanges = {};
          }
          if (draftBatchId) {
            const originalCommand = localSyncCommandsRef.current.get(draftBatchId);
            if (originalCommand) {
              await persistLocalSyncCommand({
                id: draftBatchId,
                changes: originalCommand.changes,
                requestIds: originalCommand.requestIds,
                status: "quarantined",
                attempts: originalCommand.attempts,
                nextAttemptAt: Number.MAX_SAFE_INTEGER,
                leaseUntil: null,
                lastError: duplicateAlreadyCreated
                  ? "A OS já existe na versão canônica; intenção original preservada em quarentena sem criar duplicata."
                  : "Intenção preservada em quarentena antes da reconciliação manual; a nova gravação usará a versão canônica.",
                conflicts: originalCommand.conflicts,
              });
            }
          }
          pendingChangesRef.current = null;
          pendingBatchIdRef.current = null;
          pendingSaveRequestIdsRef.current = [];
          cloudReadyRef.current = true;
          cloudUpdatedAtRef.current = latest.updated_at ?? cloudUpdatedAtRef.current;
          setCloudError(null);
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_CONFLICT_RECONCILED",
            state: latest.state,
            changes: duplicateAlreadyCreated ? {} : draftChanges ?? {},
            conflicts: Array.isArray(msg.conflicts) ? msg.conflicts : [],
            updated_at: latest.updated_at ?? null,
          }, window.location.origin);
          if (promoteQueuedCommandAfterCommit()) scheduleLocalSyncRetry(0);
          await postLocalSyncStatus(pendingChangesRef.current ? "pending" : "synced");
        } catch (err) {
          const message = err instanceof Error ? err.message : "Não foi possível carregar a versão atual da OS.";
          setCloudError(dbsControlUserFacingSyncMessage(err));
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SYNC_STATUS",
            status: "error",
            pendingCount: pendingChangesRef.current ? 1 : 0,
            error: message,
          }, window.location.origin);
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_RETRY_SAVE") {
        retryPendingSaveRef.current?.(true);
        return;
      }

      if (msg.type === "DBS_CONTROL_DISMISS_CONFLICT") {
        const conflicts = Array.isArray(msg.conflicts) ? msg.conflicts : [];
        const dismissedBatchId = pendingBatchIdRef.current
          ?? [...localSyncCommandsRef.current.values()].find((command) => command.status === "conflict" && command.conflicts?.length)?.id
          ?? null;
        const conflictingChanges = dbsControlSelectConflictingChanges(pendingChangesRef.current, conflicts);
        if (pendingChangesRef.current === conflictingChanges || conflictingChanges === null) {
          pendingChangesRef.current = conflictingChanges ? null : pendingChangesRef.current;
        } else {
          pendingChangesRef.current = dbsControlSubtractChanges(pendingChangesRef.current, conflictingChanges);
        }
        if (!pendingChangesRef.current) {
          if (dismissedBatchId) {
            const dismissedCommand = localSyncCommandsRef.current.get(dismissedBatchId);
            if (dismissedCommand) {
              await persistLocalSyncCommand({
                id: dismissedBatchId,
                changes: dismissedCommand.changes,
                requestIds: dismissedCommand.requestIds,
                status: "quarantined",
                attempts: dismissedCommand.attempts,
                nextAttemptAt: Number.MAX_SAFE_INTEGER,
                leaseUntil: null,
                lastError: "Conflito dispensado da fila ativa pelo operador; payload original preservado em quarentena.",
                conflicts: dismissedCommand.conflicts,
              });
            }
          }
          pendingBatchIdRef.current = null;
          pendingSaveRequestIdsRef.current = [];
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
          if (promoteQueuedCommandAfterCommit()) scheduleLocalSyncRetry(0);
        }
        try {
          const latest = await getCloudStateSingleFlight();
          cloudReadyRef.current = true;
          cloudUpdatedAtRef.current = latest?.updated_at ?? cloudUpdatedAtRef.current;
          setCloudError(null);
          if (latest?.state) {
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_CLOUD_STATE",
              state: latest.state,
              baseState: latest.state,
            }, window.location.origin);
          }
          await postLocalSyncStatus(pendingChangesRef.current ? "pending" : "synced");
        } catch (error) {
          logSyncEvent("conflict_dismiss_refresh_error", {
            message: error instanceof Error ? error.message : "Falha ao atualizar a OS protegida.",
          });
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_SAVE_TECHNICAL_RESPONSIBILITY") {
        const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_TECHNICAL_RESPONSIBILITY_SAVE_RESULT",
            requestId,
            ...payload,
          }, window.location.origin);
        };
        try {
          if (employeeModeRef.current) {
            reply({ ok: false, error: "Somente a administração pode alterar a responsabilidade técnica." });
            return;
          }
          const profile = await saveDbsControlTechnicalResponsibilityProfile({ data: {
            responsibleName: String(msg.profile?.responsibleName ?? ""),
            professionalTitle: String(msg.profile?.professionalTitle ?? ""),
            council: msg.profile?.council,
            councilState: String(msg.profile?.councilState ?? ""),
            registrationNumber: String(msg.profile?.registrationNumber ?? ""),
            artRecords: Array.isArray(msg.profile?.artRecords) ? msg.profile.artRecords.map((record: any) => ({
              number: String(record?.number ?? ""),
              serviceScope: String(record?.serviceScope ?? ""),
              clientId: String(record?.clientId ?? ""),
              siteId: String(record?.siteId ?? ""),
              appliesGlobally: record?.appliesGlobally === true,
              scopeDescription: String(record?.scopeDescription ?? ""),
              validFrom: String(record?.validFrom ?? ""),
              validUntil: String(record?.validUntil ?? ""),
            })) : [],
            expectedVersion: Number(msg.profile?.expectedVersion ?? 0),
          } });
          reply({ ok: true, profile });
        } catch (error) {
          reply({ ok: false, error: error instanceof Error ? error.message : "Não foi possível salvar a responsabilidade técnica." });
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_REGISTER_EQUIPMENT") {
        const requestId = String(msg.requestId ?? "").trim().slice(0, 160);
        const reply = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_REGISTER_EQUIPMENT_RESULT",
            requestId,
            ...payload,
          }, window.location.origin);
        };
        try {
          if (!employeeModeRef.current) {
            throw new Error("O cadastro direto de equipamento está disponível somente no acesso do colaborador.");
          }
          if (!requestId || !msg.equipment || typeof msg.equipment !== "object" || Array.isArray(msg.equipment)) {
            throw new Error("Dados do equipamento inválidos. Nenhum registro foi enviado.");
          }

          const equipment = msg.equipment as Record<string, any>;
          const equipmentId = String(equipment.id ?? "").trim();
          const workOrderId = String(
            equipment.ordemServicoId ?? equipment.workOrderId ?? equipment.work_order_id ?? "",
          ).trim();
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(equipmentId)
            || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workOrderId)) {
            throw new Error("Não foi possível identificar o equipamento e a OS de origem.");
          }

          let committed: { equipment: any; workOrder: any; version: number } | null = null;
          let lastConflictMessage = "";
          for (let attempt = 0; attempt < 3; attempt += 1) {
            // Releitura canônica por tentativa: o técnico pode ter outra ação
            // legítima em paralelo. Nunca reenvia uma cópia antiga da OS.
            const cloud = await getCloudStateSingleFlight();
            const cloudState = cloud?.state && typeof cloud.state === "object" && !Array.isArray(cloud.state)
              ? cloud.state as Record<string, any>
              : null;
            const orders = Array.isArray(cloudState?.ordens) ? cloudState.ordens : [];
            const currentOrder = orders.find((order: any) => String(order?.id ?? "") === workOrderId);
            if (!currentOrder) {
              throw new Error("A OS não foi localizada na base oficial. Atualize a lista de OS antes de tentar novamente.");
            }

            const currentIds = [
              ...(Array.isArray(currentOrder.equipamentosIds) ? currentOrder.equipamentosIds : []),
              ...(Array.isArray(currentOrder.equipamentoIds) ? currentOrder.equipamentoIds : []),
              ...(currentOrder.equipamentoId ? [currentOrder.equipamentoId] : []),
            ].map((id: unknown) => String(id ?? "").trim()).filter(Boolean);
            const linkedIds = [...new Set([...currentIds, equipmentId])];
            const nextOrder = {
              ...currentOrder,
              equipamentosIds: linkedIds,
              equipamentoIds: linkedIds,
              equipamentoId: currentOrder.equipamentoId || equipmentId,
              equipamentoCadastradoNaOS: true,
              equipamentoAtualizadoEm: new Date().toISOString(),
            };

            const deltaRequestId = (`equipment-register:${requestId}:${attempt}`).slice(0, 160);
            const result = await withDbsControlTransientRetry(() => applyDbsControlDelta({
              data: {
                requestId: deltaRequestId,
                changes: {
                  equipamentos: [equipment],
                  ordens: [nextOrder],
                },
              },
            }));

            const conflicts = Array.isArray(result?.conflicts) ? result.conflicts : [];
            if (result?.ok === true && conflicts.length === 0) {
              // applyDbsControlDelta só retorna ok após persistir o equipamento,
              // confirmar o vínculo relacional e concluir o RPC da OS (histórico,
              // versão e Outbox). Exigir também o ACK canônico desta OS.
              const appliedOrder = (Array.isArray(result?.appliedOrders) ? result.appliedOrders : [])
                .find((item: any) => String(item?.id ?? "") === workOrderId);
              const canonicalVersion = Number(appliedOrder?.version ?? 0);
              if (!appliedOrder || !Number.isFinite(canonicalVersion) || canonicalVersion <= 0) {
                throw new Error("O equipamento foi enviado, mas a OS não devolveu confirmação relacional completa. Mantenha a tela aberta e tente novamente com o mesmo cadastro.");
              }
              committed = {
                equipment,
                workOrder: { ...nextOrder, version: canonicalVersion },
                version: canonicalVersion,
              };
              break;
            }

            const onlyVersionConflicts = conflicts.length > 0
              && conflicts.every((conflict: any) => String(conflict?.code ?? "") === "DBS_OS_CONFLICT");
            lastConflictMessage = conflicts.map((conflict: any) => String(conflict?.message ?? "")).filter(Boolean).join(" ");
            if (!onlyVersionConflicts || attempt === 2) {
              throw new Error(lastConflictMessage || "A OS não confirmou a atualização relacional do equipamento.");
            }
          }

          if (!committed) {
            throw new Error(lastConflictMessage || "Não foi possível confirmar a sincronização do equipamento com a OS.");
          }

          // Esta operação é independente da fila genérica do autosave, mas usa
          // a mesma RPC relacional da OS: versão, evento, histórico e Outbox.
          reply({
            ok: true,
            linked: true,
            equipmentId,
            workOrderId,
            equipment: committed.equipment,
            workOrder: committed.workOrder,
            orderVersion: committed.version,
          });
          sendDashboardSummary();
        } catch (error) {
          reply({
            ok: false,
            error: error instanceof Error ? error.message : "Não foi possível cadastrar e vincular o equipamento.",
          });
        }
        return;
      }

      if (msg.type === "DBS_CONTROL_SAVE") {
        const requestId = typeof msg.requestId === "string" && msg.requestId.trim()
          ? msg.requestId.trim().slice(0, 160)
          : `autosave:${crypto.randomUUID()}`;
        if (requestId.startsWith("reconcile:")) {
          logSyncEvent("legacy_reconcile_blocked", { requestId });
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SAVE_ACK", requestId, ok: false,
            error: "A reconciliação automática legada foi bloqueada. A cópia local foi preservada para auditoria; nenhum dado foi sobrescrito.",
          }, window.location.origin);
          return;
        }
        if (!msg.changes || typeof msg.changes !== "object" || Array.isArray(msg.changes)) {
          iframeRef.current?.contentWindow?.postMessage({
            type: "DBS_CONTROL_SAVE_ACK", requestId, ok: false,
            error: "O cliente enviou um snapshot antigo. Atualize a tela para usar o salvamento relacional por deltas.",
          }, window.location.origin);
          return;
        }
        await hydrateLocalSyncQueue();
        const incomingChanges = msg.changes as Record<string, any[]>;
        if (saveInFlightRef.current) {
          if (!queuedBatchIdRef.current) queuedBatchIdRef.current = requestId;
          queuedChangesRef.current = mergeDbsControlChanges(queuedChangesRef.current, incomingChanges);
          if (requestId && !queuedRequestIdsRef.current.includes(requestId)) queuedRequestIdsRef.current.push(requestId);
          if (queuedBatchIdRef.current && queuedChangesRef.current) {
            const queued = await persistLocalSyncCommand({
              id: queuedBatchIdRef.current,
              changes: queuedChangesRef.current,
              requestIds: queuedRequestIdsRef.current,
              status: "pending",
            });
            await postLocalSyncStatus("pending");
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_SAVE_ACK",
              requestId,
              ok: queued.durable === true,
              queuedLocally: queued.durable === true,
              pendingCount: 1,
              error: queued.durable
                ? undefined
                : "Não foi possível guardar a segunda alteração de forma durável. Mantenha o aplicativo aberto e reconecte.",
            }, window.location.origin);
          }
          return;
        }
        if (!pendingBatchIdRef.current) pendingBatchIdRef.current = requestId;
        pendingChangesRef.current = mergeDbsControlChanges(pendingChangesRef.current, incomingChanges);
        if (requestId && !pendingSaveRequestIdsRef.current.includes(requestId)) pendingSaveRequestIdsRef.current.push(requestId);
        if (pendingBatchIdRef.current && pendingChangesRef.current) {
          await persistLocalSyncCommand({
            id: pendingBatchIdRef.current,
            changes: pendingChangesRef.current,
            requestIds: pendingSaveRequestIdsRef.current,
            status: "pending",
          });
        }
        if (!cloudReadyRef.current) {
          await postLocalSyncStatus("pending");
        }
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        if (msg.critical === true) {
          // O fechamento de OS já salvou a evidência. Não deixe o app móvel
          // suspender durante a janela de debounce: envie o delta crítico
          // imediatamente e aguarde ACK da OS correta no iframe.
          logSyncEvent("critical_work_order_close_immediate_flush", { requestId });
          retryPendingSaveRef.current?.();
          return;
        }
        saveTimerRef.current = setTimeout(() => {
          saveTimerRef.current = null;
          retryPendingSaveRef.current?.();
        }, 450);
      }
    };

    window.addEventListener("message", handler);

    // Supabase Realtime: somente tabelas relacionais canônicas, reconexão automática
    // e fallback de 30 s. Snapshots não são mais canal de gravação nem de sincronização.
    let refreshInFlight = false;
    let refreshGeneration = 0;
    let disposed = false;
    let realtimeRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let deferredRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let deferredRefreshRequested = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let initialHydrationRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let initialHydrationRetryAttempt = 0;
    let realtimeChannel: ReturnType<typeof supabase.channel> | null = null;
    let realtimeSubscriptionGeneration = 0;
    let realtimeOwnerId: string = crypto.randomUUID();
    try {
      const existingOwnerId = window.sessionStorage.getItem("dbs-control-realtime-owner");
      realtimeOwnerId = existingOwnerId || realtimeOwnerId;
      window.sessionStorage.setItem("dbs-control-realtime-owner", realtimeOwnerId);
    } catch {
      // sessionStorage can be unavailable in a restricted/private context;
      // the per-effect UUID still gives this mounted shell a unique topic.
    }
    deliveryClientInstanceId = realtimeOwnerId;
    const scheduleDeferredRefresh = () => {
      deferredRefreshRequested = true;
      if (disposed || deferredRefreshTimer) return;
      // A Realtime notification that arrives during a read or a local save is
      // not discarded. Retry after the current critical section/debounce has
      // released, keeping the trailing refresh bounded to one timer.
      deferredRefreshTimer = setTimeout(() => {
        deferredRefreshTimer = null;
        if (disposed || !deferredRefreshRequested) return;
        if (refreshInFlight || saveTimerRef.current) {
          scheduleDeferredRefresh();
          return;
        }
        deferredRefreshRequested = false;
        void refreshLatestCloudState(true);
      }, 250);
    };
    const scheduleRealtimeRefresh = () => {
      if (disposed) return;
      // A single OS update can emit several row/event notifications. Collapse
      // that burst into one canonical read, without dropping a later burst.
      if (realtimeRefreshTimer) clearTimeout(realtimeRefreshTimer);
      realtimeRefreshTimer = setTimeout(() => {
        realtimeRefreshTimer = null;
        void refreshLatestCloudState(true);
      }, 250);
    };
    const refreshLatestCloudState = async (force = false) => {
      if (disposed) return false;
      if (saveTimerRef.current || refreshInFlight) {
        scheduleDeferredRefresh();
        return false;
      }
      refreshInFlight = true;
      const generation = ++refreshGeneration;
      try {
        const latest = await getCloudStateSingleFlight();
        if (disposed || generation !== refreshGeneration) return false;
        if (!latest?.state || !latest.updated_at) {
          scheduleInitialHydrationRetry();
          return false;
        }
        // O payload do colaborador é filtrado no servidor; o cache local pode conter arrays maiores por design.
        // A leitura remota é canônica em todos os modos: uma resposta menor é
        // diagnosticada, mas nunca completada com cache local nem regravada.
        const latestCloudState = latest.state as Record<string, unknown>;
        if (employeeModeRef.current) setEmployeeOfflineState(latestCloudState);
        const reconciledLatestState = latestCloudState;
        if (!employeeModeRef.current && dbsControlStateIsSmallerThan(localRecoveryStateRef.current, latestCloudState)) {
          console.warn("DBS Control: snapshot remoto menor durante o realtime; cópia local preservada somente para auditoria.");
        }
        // A falha na leitura inicial não pode bloquear todas as tentativas seguintes.
        // A primeira leitura válida também libera a fila de gravação do iframe.
        cloudReadyRef.current = true;
        initialHydrationRetryAttempt = 0;
        if (initialHydrationRetryTimer) clearTimeout(initialHydrationRetryTimer);
        initialHydrationRetryTimer = null;
        if (pendingChangesRef.current || queuedChangesRef.current || saveTimerRef.current || saveInFlightRef.current) {
          // A pending local save must not freeze delivery of newly assigned OS.
          // The iframe receives a dedicated append-only message: it adds only
          // rows absent from its local state and never replaces an OS currently
          // being edited or a signature/execution draft waiting for an ACK.
          if (employeeModeRef.current) {
            iframeRef.current?.contentWindow?.postMessage({
              type: "DBS_CONTROL_COLLABORATOR_CLOUD_ADDITIONS",
              state: latestCloudState,
              pendingChanges: mergeDbsControlChanges(pendingChangesRef.current, queuedChangesRef.current ?? {}),
              updated_at: latest.updated_at,
            }, window.location.origin);
            cloudUpdatedAtRef.current = latest.updated_at;
            logSyncEvent("collaborator_cloud_additions_delivered", {
              incomingOrders: Array.isArray(latestCloudState.ordens) ? latestCloudState.ordens.length : 0,
              pendingSave: Boolean(pendingChangesRef.current || queuedChangesRef.current || saveInFlightRef.current),
            });
          }
          // Keep the durable queue summary and last server error attached to
          // this status update. The new OS delivery does not ACK or replay
          // the pending local command.
          await postLocalSyncStatus("pending");
          return true;
        }
        if (force || latest.updated_at !== cloudUpdatedAtRef.current) {
          logSyncEvent("canonical_reconciled", { forced: force, changed: latest.updated_at !== cloudUpdatedAtRef.current });
          cloudUpdatedAtRef.current = latest.updated_at;
          iframeRef.current?.contentWindow?.postMessage({ type: "DBS_CONTROL_CLOUD_STATE", state: reconciledLatestState, baseState: latestCloudState }, window.location.origin);
          sendDashboardSummary();
        }
        setCloudError(null);
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Falha ao atualizar as OS atribuídas.";
        logSyncEvent("realtime_recovery_error", { message });
        setCloudError(dbsControlUserFacingSyncMessage(err));
        scheduleInitialHydrationRetry();
        return false;
      } finally {
        refreshInFlight = false;
        if (deferredRefreshRequested) scheduleDeferredRefresh();
      }
    };
    const scheduleInitialHydrationRetry = () => {
      if (disposed || cloudReadyRef.current || initialHydrationRetryTimer) return;
      const delayMs = Math.min(30000, 3000 * (2 ** initialHydrationRetryAttempt));
      initialHydrationRetryAttempt = Math.min(initialHydrationRetryAttempt + 1, 4);
      initialHydrationRetryTimer = setTimeout(() => {
        initialHydrationRetryTimer = null;
        if (disposed || cloudReadyRef.current || navigator.onLine === false) return;
        void refreshLatestCloudState(true).then((ready) => {
          if (!ready) scheduleInitialHydrationRetry();
        });
      }, delayMs);
    };
    const subscribeToCanonicalTables = () => {
      if (disposed) return;
      // Keep the topic owned by this mounted shell. Removing every channel with
      // a shared name used to make a second tab/hot-reload disconnect the first.
      const channelName = `dbs-control-work-orders-realtime:${realtimeOwnerId}:${crypto.randomUUID()}`;
      const subscriptionGeneration = ++realtimeSubscriptionGeneration;
      const previousChannel = realtimeChannel;
      realtimeChannel = null;
      if (previousChannel) void supabase.removeChannel(previousChannel);
      // Only remove channels owned by this browser tab.  The old global sweep
      // disconnected an active second tab whenever one shell reconnected.
      const channelPrefix = `realtime:dbs-control-work-orders-realtime:${realtimeOwnerId}:`;
      for (const existing of supabase.getChannels()) {
        if (existing.topic.startsWith(channelPrefix)) void supabase.removeChannel(existing);
      }
      realtimeChannel = supabase.channel(channelName)
        .on("postgres_changes", { event: "*", schema: "public", table: "dbs_control_work_orders" }, () => {
          scheduleRealtimeRefresh();
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "dbs_control_work_order_events" }, () => {
          scheduleRealtimeRefresh();
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "dbs_control_clients" }, () => {
          scheduleRealtimeRefresh();
        })
        .subscribe((status) => {
          if (disposed || subscriptionGeneration !== realtimeSubscriptionGeneration) return;
          logSyncEvent("realtime_status", { status });
          if (status === "SUBSCRIBED") {
            // Realtime can reconnect after missing events while the device slept.
            // Always reconcile the full server-filtered state on subscription.
            void refreshLatestCloudState(true);
            setCloudError(null);
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            logSyncEvent("realtime_retry", { status, delayMs: 3000 });
            setCloudError("Realtime desconectado. Recuperação automática em andamento.");
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
              if (disposed || subscriptionGeneration !== realtimeSubscriptionGeneration) return;
              const previous = realtimeChannel;
              realtimeChannel = null;
              if (previous) void supabase.removeChannel(previous);
              subscribeToCanonicalTables();
            }, 3000);
          }
        });
    };
    subscribeToCanonicalTables();
    // Não depender do evento SUBSCRIBED para a primeira reconciliação:
    // após 3 s, faz leitura autoritativa direta se o handshake Realtime ainda
    // não tiver estabilizado. A leitura não grava nem sobrescreve dados locais.
    const realtimeInitialFallbackTimer = setTimeout(() => {
      // Tentar a leitura mesmo quando a inicialização falhou; caso contrário, cloudReadyRef
      // permanece false e o fallback nunca consegue recuperar a conexão sozinho.
      if (!disposed) void refreshLatestCloudState(true);
    }, 3000);
    // Fallback periódico leve: primeiro lê um cursor indexado (1 linha). A
    // hidratação completa só acontece quando o cursor mudou, evitando milhares
    // de objetos e eliminando a dependência exclusiva do websocket.
    let syncPollInFlight = false;
    const pollSyncCursor = async () => {
      // Realtime is the fast path. The cursor poll is only a correctness
      // fallback for an active tab; polling hidden/offline tabs multiplies
      // auth + scope lookups and was saturating the PostgREST pool on mobile.
      if (disposed || syncPollInFlight || document.visibilityState !== "visible" || navigator.onLine === false) return;
      syncPollInFlight = true;
      try {
        if (!cloudReadyRef.current) {
          const hydrated = await refreshLatestCloudState(true);
          if (!hydrated) scheduleInitialHydrationRetry();
          return;
        }
        const cursorResult = await withDbsControlTransientRetry(() => getDbsControlSyncCursor());
        const nextCursor = cursorResult?.cursor ?? null;
        if (syncCursorRef.current === null) {
          // The first cursor is not proof that this device has the latest OS.
          // Force an authoritative catch-up before accepting it as the baseline;
          // otherwise an event missed before subscription/poll startup is lost.
          const refreshed = await refreshLatestCloudState(true);
          if (refreshed) syncCursorRef.current = nextCursor;
        } else if (nextCursor !== syncCursorRef.current) {
          const refreshed = await refreshLatestCloudState(true);
          if (refreshed) syncCursorRef.current = nextCursor;
        }
      } catch (err) {
        logSyncEvent("sync_cursor_error", { message: err instanceof Error ? err.message : "Falha ao consultar o cursor de sincronização." });
      } finally {
        syncPollInFlight = false;
      }
    };
    const refreshTimer = setInterval(() => { void pollSyncCursor(); }, 30000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        retryPendingSaveRef.current?.();
        // Resume from sleep/background with a canonical catch-up, not only a
        // best-effort timestamp comparison which may miss an OS delivery.
        void refreshLatestCloudState(true);
        void flushDeliveryAcks();
      }
    };
    const handleOfflineQueueImported = () => {
      // Wait for an earlier hydration to finish before refreshing IndexedDB;
      // this prevents two queue readers from racing over the command map.
      const previousHydration = localSyncHydrationRef.current ?? Promise.resolve();
      void previousHydration.catch(() => {}).then(() => {
        if (disposed) return;
        localSyncHydrationRef.current = null;
        return hydrateLocalSyncQueue();
      }).then(() => {
        if (disposed) return;
        retryPendingSaveRef.current?.(true);
        void postLocalSyncStatus("pending");
      });
    };
    window.addEventListener("dbs:offline-package-unlocked", handleOfflineQueueImported);

    const handleOnline = () => {
      logSyncEvent("network_online");
      retryPendingSaveRef.current?.(true);
      // The device may have missed Realtime notifications while offline.
      void refreshLatestCloudState(true);
      void flushDeliveryAcks();
    };
    const handleOffline = () => {
      logSyncEvent("network_offline");
      void postLocalSyncStatus("pending");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("focus", handleVisibilityChange);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      disposed = true;
      window.removeEventListener("message", handler);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("dbs:offline-package-unlocked", handleOfflineQueueImported);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("focus", handleVisibilityChange);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearInterval(refreshTimer);
      if (deliveryAckRetryTimer) clearTimeout(deliveryAckRetryTimer);
      deliveryAckRetryTimer = null;
      deliveryAckQueue.clear();
      clearTimeout(realtimeInitialFallbackTimer);
      if (realtimeRefreshTimer) clearTimeout(realtimeRefreshTimer);
      if (deferredRefreshTimer) clearTimeout(deferredRefreshTimer);
      realtimeRefreshTimer = null;
      deferredRefreshTimer = null;
      deferredRefreshRequested = false;
      if (initialHydrationRetryTimer) clearTimeout(initialHydrationRetryTimer);
      initialHydrationRetryTimer = null;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      realtimeSubscriptionGeneration += 1;
      if (realtimeChannel) void supabase.removeChannel(realtimeChannel);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (localSyncRetryTimerRef.current) clearTimeout(localSyncRetryTimerRef.current);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      employeeFrameDocumentRef.current = null;
    };
  }, [profile.data?.id, access.data?.employee?.id, access.data?.enabled, access.isLoading, access.isError]);

  if (profile.isLoading || access.isLoading) {
    return <div className="min-h-screen grid place-items-center bg-slate-50 text-sm text-slate-500">Carregando DBS CONTROL...</div>;
  }

  if (access.isError) {
    const accessErrorMessage = access.error instanceof Error ? access.error.message : "";
    const accessErrorIsTransient = isDbsControlTransientError(access.error)
      || /invalid api key|jwt|unauthorized|network|fetch failed/i.test(accessErrorMessage);
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
        <section role="alert" className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <h1 className="text-xl font-black text-slate-900">Não foi possível verificar o acesso ao DBS CONTROL</h1>
          <p className="mt-3 break-words text-sm text-slate-600">
            {accessErrorIsTransient
              ? "A conexão está temporariamente indisponível. Tente novamente; seus dados operacionais não foram alterados."
              : "O serviço de acesso não respondeu corretamente. Tente novamente ou volte ao painel."}
          </p>
          {accessErrorMessage && (
            <details className="mt-3 text-left text-[11px] text-slate-400">
              <summary className="cursor-pointer select-none">Detalhes técnicos</summary>
              <code className="mt-2 block break-words rounded-lg bg-slate-50 p-2">{accessErrorMessage}</code>
            </details>
          )}
          <button onClick={() => void access.refetch()} className="mt-5 min-h-11 rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white">Tentar novamente</button>
          <button onClick={() => navigate({ to: "/admin" })} className="ml-3 mt-5 min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700">Voltar ao painel</button>
        </section>
      </main>
    );
  }

  if (!access.data?.enabled) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-50 p-6">
        <section className="max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <h1 className="text-xl font-black text-slate-900">DBS CONTROL não liberado</h1>
          <p className="mt-2 text-sm text-slate-500">O RH ainda não liberou o módulo DBS CONTROL para este funcionário.</p>
          <button onClick={() => navigate({ to: "/folha-ponto", replace: true })} className="mt-5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-black text-white">Voltar para Folha de Ponto</button>
        </section>
      </main>
    );
  }

  const employeeName = access.data.employee?.full_name ?? profile.data?.full_name ?? "";
  const employeeMode = !access.data.administrative;
  employeeModeRef.current = employeeMode;
  // Cache-bust the legacy static shell after each operational hardening pass.
  // The shell is intentionally isolated in a full-width block so a stale
  // preview/debug node can never render beside the actual DBS CONTROL UI.
  const src = employeeMode
    ? `/dbs-control.html?mode=employee&employee_id=${encodeURIComponent(access.data.employee?.id ?? "")}&employee_name=${encodeURIComponent(employeeName)}&employee_email=${encodeURIComponent(access.data.employee?.email ?? "")}&can_issue_os=${access.data.employee?.can_issue_work_orders ? "1" : "0"}&base_active=${access.data.employee?.base_active ? "1" : "0"}&base_name=${encodeURIComponent(access.data.employee?.base_name ?? "")}&v=20261209-technician-management-2-20261209-technician-lifecycle-1-20261209-collaborator-equipment-registration-1-20261209-os-grids-1-20261209-os-filter-combo-ux-1-20261211-employee-execution-stability-1-20261211-day-activities-list-only-1-20261211-postmessage-origin-1-20261216-equipment-environment-visibility-1-20261216-mobile-equipment-search-1-20261216-os-company-group-filter-1-20261216-os-scheduling-backdating-1-20261218-per-user-sync-queue-2-20261218-green-ack-signature-layout-1-20261218-delivery-receipts-1`
    : "/dbs-control.html?v=20261209-technician-management-2-20261209-technician-lifecycle-1-20261209-collaborator-equipment-registration-1-20261209-os-grids-1-20261209-os-filter-combo-ux-1-20261211-employee-execution-stability-1-20261211-day-activities-list-only-1-20261211-postmessage-origin-1-20261216-equipment-environment-visibility-1-20261216-mobile-equipment-search-1-20261216-os-company-group-filter-1-20261216-os-scheduling-backdating-1-20261218-per-user-sync-queue-2-20261218-green-ack-signature-layout-1-20261218-delivery-receipts-1"

  if (employeeMode) {
    return (
      <main className="relative flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[#f4f8fc]">
        {cloudError && (
          <section role="status" aria-live="polite" className="pointer-events-none absolute inset-x-3 top-3 z-20 rounded-xl border border-amber-200 bg-amber-50/95 px-3 py-2 shadow-sm backdrop-blur">
            <p className="text-xs font-bold text-amber-800">Sincronização em recuperação</p>
            <p className="mt-0.5 break-words text-[11px] text-amber-900">{cloudError}</p>
          </section>
        )}
        <iframe ref={iframeRef} title="DBS CONTROL" src={src} onLoad={handleEmployeeFrameLoad} className="min-h-0 w-full flex-1 border-0" allow="camera; geolocation" />
        <DbsControlOfflinePreparation
          state={employeeOfflineState}
          identity={{
            employeeId: access.data.employee?.id ?? "",
            employeeName,
            employeeEmail: access.data.employee?.email ?? null,
            baseActive: access.data.employee?.base_active ?? false,
            baseName: access.data.employee?.base_name ?? null,
          }}
          onQueueImported={() => window.dispatchEvent(new Event("dbs:offline-package-unlocked"))}
        />
        {employeeMaterialRequestOpen && (
          <section role="dialog" aria-modal="true" aria-label="Solicitação de materiais" className="absolute inset-0 z-30 flex min-h-0 flex-col bg-[#f4f8fc]">
            <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Solicitar material ao Financeiro</h2>
                <p className="text-xs text-slate-500">Pedido operacional · sem acesso a custos ou compras</p>
              </div>
              <button type="button" onClick={() => setEmployeeMaterialRequestOpen(false)} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Voltar aos atendimentos
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <DbsOperationalInventoryPage
                key={employeeMaterialRequestToken}
                initialSection="purchases"
                initialRequestType="new_part"
                initialWorkOrderId={employeeMaterialRequestWorkOrderId}
                requestToken={employeeMaterialRequestToken}
              />
            </div>
          </section>
        )}
        {mapsLaunchUrl && <DbsControlMapsLaunchDialog url={mapsLaunchUrl} onClose={() => setMapsLaunchUrl(null)} />}
      </main>
    );
  }

  return (
    <main className="flex h-[100dvh] min-h-0 flex-col overflow-hidden admin-mobile-shell bg-[#f4f8fc] pb-20 lg:pb-0">
      <div className="min-h-0 flex-1">
        <iframe
          ref={iframeRef}
          title="DBS CONTROL"
          src={src}
          onLoad={handleEmployeeFrameLoad}
          className="admin-mobile-iframe min-h-0 h-full w-full border-0"
          allow="camera; geolocation"
        />
      </div>
      {inventoryPortals.parts && createPortal(
        <DbsOperationalInventoryPage initialSection="parts" requestToken={inventoryPortals.parts.requestToken} initialRequestType={inventoryPortals.parts.initialRequestType} />,
        inventoryPortals.parts.target,
      )}
      {inventoryPortals.purchases && createPortal(
        <DbsOperationalInventoryPage initialSection="purchases" initialQuoteId={inventoryPortals.purchases.quoteId} requestToken={inventoryPortals.purchases.requestToken} initialRequestType={inventoryPortals.purchases.initialRequestType} initialWorkOrderId={inventoryPortals.purchases.initialWorkOrderId} />,
        inventoryPortals.purchases.target,
      )}
      {mapsLaunchUrl && <DbsControlMapsLaunchDialog url={mapsLaunchUrl} onClose={() => setMapsLaunchUrl(null)} />}
      <MobileAdminNavigation active="operation" />
    </main>
  );
}
