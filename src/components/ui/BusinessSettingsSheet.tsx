import { useRef, useState, useEffect } from "react";
import { useDelayedDismiss } from "@/hooks/usePresence";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/** Matches --dur-3, the sheet duration token. */
const SHEET_MS = 280;
import { X, Plus, Trash2, Pencil } from "lucide-react";
import SelectorField from "./SelectorField";
import type { CropConfig, BusinessSettings } from "@/types";
import { useT } from "@/lib/i18n";
import { loadBusinessSettings, saveBusinessSettings } from "@/lib/reminderEngine";
import { useUIStore } from "@/stores/uiStore";

const PRESET_CROPS = ["Cotton", "Wheat", "Rice", "Sugarcane", "Maize", "Tobacco"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

interface Props { onClose: () => void; onSave: () => void; }

export default function BusinessSettingsSheet({ onClose, onSave }: Props) {
  const t = useT();
  const addToast = useUIStore((s) => s.addToast);
  /**
   * The crops and their harvest month/day live in `business_settings` (setting_key `crops`) — the
   * row `reminderEngine` reads when it schedules a "Before harvest season" reminder. This sheet
   * used to keep the list in localStorage only, so a harvest period configured here never reached
   * the engine; it now reads and writes the same row.
   */
  const [settings, setSettings] = useState<BusinessSettings>({ crops: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** A ref, not the state above: two taps in one task both read the old `saving`. */
  const savingRef = useRef(false);
  const [customCrop, setCustomCrop] = useState("");
  /** Which chip is being renamed in place, and what is typed so far. */
  const [editingCrop, setEditingCrop] = useState<string | null>(null);
  const [chipDraft, setChipDraft] = useState("");
  /** In-flight crop names, keyed by the name they started with. Only used while typing. */
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const { closing, dismiss } = useDelayedDismiss(onClose, SHEET_MS);
  // Laptop: a centred dialog instead of a full-width strip at the bottom of the window.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const selectedNames = settings.crops.map(c => c.name);

  // Lock background scroll
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, []);

  // The saved schedule, from the row the reminder engine schedules against.
  useEffect(() => {
    let alive = true;
    void loadBusinessSettings().then((loaded) => {
      if (!alive) return;
      setSettings(loaded);
      setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  function toggleCrop(name: string) {
    setSettings(prev => {
      const exists = prev.crops.find(c => c.name === name);
      if (exists) return { ...prev, crops: prev.crops.filter(c => c.name !== name) };
      const dm = name === "Cotton" ? 8 : name === "Wheat" ? 4 : name === "Rice" ? 10 : name === "Sugarcane" ? 3 : 7;
      return { ...prev, crops: [...prev.crops, { name, harvestMonth: dm, harvestDay: 1 }] };
    });
  }

  /**
   * Removing a crop from the shop's list, whichever way it was added: a preset chip and a crop
   * typed into "Add custom crop" are the same row in `settings.crops`, so both must be deletable
   * from the same place — the chip that shows them.
   */
  function removeCrop(name: string) {
    setEditingCrop((current) => (current === name ? null : current));
    setSettings(prev => ({ ...prev, crops: prev.crops.filter(c => c.name !== name) }));
  }

  function updateHarvestMonth(name: string, month: number) {
    setSettings(prev => ({ ...prev, crops: prev.crops.map(c => c.name === name ? { ...c, harvestMonth: month } : c) }));
  }

  function updateHarvestDay(name: string, day: number) {
    setSettings(prev => ({ ...prev, crops: prev.crops.map(c => c.name === name ? { ...c, harvestDay: day } : c) }));
  }

  function addCustomCrop() {
    const n = customCrop.trim();
    if (!n || selectedNames.includes(n)) return;
    toggleCrop(n);
    setCustomCrop("");
  }

  async function handleSave() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await saveBusinessSettings(settings);
    } catch {
      // Nothing was written, so nothing may be reported as saved: the sheet stays open with the
      // owner's edits in it, and the failure is said out loud instead of a silent close.
      addToast(t("settings.harvestPeriods.saveFailed"), "error");
      return;
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
    onSave();
    onClose();
  }

  /**
   * Renaming a crop in place.
   *
   * The name is the key every other row in this list is matched by, so two rows may never share
   * one: a rename that collides with an existing crop, or leaves the field empty, is dropped and
   * the old name stays. Committed on leaving the field or on Enter rather than per keystroke, so
   * the list does not re-order itself around what is being typed.
   */
  function commitRename(oldName: string, raw: string) {
    const next = raw.trim();
    setNameDrafts((prev) => {
      const copy = { ...prev };
      delete copy[oldName];
      return copy;
    });
    if (!next || next === oldName) return;
    if (settings.crops.some((c) => c.name === next)) return;
    setSettings((prev) => ({
      ...prev,
      crops: prev.crops.map((c) => (c.name === oldName ? { ...c, name: next } : c)),
    }));
  }

  /**
   * The app's field shape, not a raw input: a bare <input> inherits the browser's square border and
   * a square focus ring, which is what made "Add custom crop" and the crop name look like two
   * foreign boxes inside a sheet full of rounded fields.
   */
  const fieldStyle = {
    background: "var(--field-bg)",
    color: "var(--text-primary)",
    borderRadius: 24,
    border: "none",
  };

  const labelCls = "ds-section-label mb-2 block";

  return (
    <div
      className={`fixed inset-0 z-50 flex ds-backdrop ${
        isDesktop ? "items-center justify-center p-6" : "items-end"
      } ${
        closing ? "ds-anim-backdrop-out ds-anim-leaving" : "ds-anim-backdrop-in"
      }`}
      onClick={closing ? undefined : dismiss}
    >
      <div
        className={`w-full mx-auto flex flex-col ${
          isDesktop ? "max-w-[560px] rounded-[24px]" : "max-w-[480px] rounded-t-[24px]"
        } ${
          closing ? "ds-anim-sheet-out" : "ds-anim-sheet-in"
        }`}
        style={{ background: "var(--tone-sheet)", maxHeight: isDesktop ? "min(86vh, 760px)" : "85vh" }}
        onClick={(e) => e.stopPropagation()}
      >

        {/* Header */}
        <div className="px-5 pb-4 flex items-center justify-between">
          <p className="text-14 font-semibold" style={{ color: "var(--text-primary)" }}>{t("common.businessSettings")}</p>
          <button
            onClick={dismiss}
            className="size-8 rounded-full flex items-center justify-center ds-pressable"
            style={{ background: "var(--sheet-chip)" }}
          >
            <X size={16} style={{ color: "var(--text-secondary)" }} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="px-5 pb-6 flex flex-col gap-5 overflow-y-auto" style={{ flex: 1 }}>

          {/* Crop selection */}
          <div>
            <p className={labelCls} style={{ color: "var(--text-secondary)" }}>{t("settings.cropsQuestion")}</p>
            <div className="flex flex-wrap gap-2">
              {/* Chosen crops first — each one carries its own rename and remove, so the list can
                  be edited where it is read instead of only in the harvest cards below. */}
              {settings.crops.map(({ name }) => {
                const editing = editingCrop === name;
                return (
                  <div
                    key={name}
                    className="flex items-center gap-1 h-10 ps-4 pe-1 rounded-full"
                    style={{ background: "var(--brand)", color: "#0a0a0a" }}
                    data-testid={`crop-chip-${name}`}
                  >
                    {editing ? (
                      <input
                        autoFocus
                        value={chipDraft}
                        onChange={(e) => setChipDraft(e.target.value)}
                        onBlur={() => { commitRename(name, chipDraft); setEditingCrop(null); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitRename(name, chipDraft);
                            setEditingCrop(null);
                          }
                          if (e.key === "Escape") setEditingCrop(null);
                        }}
                        aria-label={t("bizSettings.renameCrop")}
                        className="h-8 w-[112px] bg-transparent text-13 font-medium outline-none"
                        style={{ color: "#0a0a0a" }}
                      />
                    ) : (
                      <span className="text-13 font-medium">{name}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => { setEditingCrop(name); setChipDraft(name); }}
                      aria-label={`${t("bizSettings.renameCrop")}: ${name}`}
                      data-testid={`crop-chip-edit-${name}`}
                      className="size-7 rounded-full flex items-center justify-center ds-pressable"
                      style={{ background: "rgba(0,0,0,0.14)" }}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeCrop(name)}
                      aria-label={`${t("bizSettings.removeCrop")}: ${name}`}
                      data-testid={`crop-chip-remove-${name}`}
                      className="size-7 rounded-full flex items-center justify-center ds-pressable"
                      style={{ background: "rgba(0,0,0,0.14)" }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}

              {/* The presets that are not chosen yet: one tap adds them. */}
              {PRESET_CROPS.filter(crop => !selectedNames.includes(crop)).map(crop => (
                <button
                  key={crop}
                  onClick={() => toggleCrop(crop)}
                  className="h-10 px-4 rounded-full text-13 font-medium transition-colors"
                  style={{
                    background: "var(--surface-2)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--divider)",
                  }}
                >
                  {crop}
                </button>
              ))}
            </div>

            {/* Add custom crop */}
            <div className="flex items-center gap-2 mt-3">
              <input
                value={customCrop}
                onChange={(e) => setCustomCrop(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addCustomCrop(); }}
                placeholder={t("bizSettings.addCropPlaceholder")}
                className="flex-1 h-12 px-4 text-13 outline-none rounded-full"
                style={{ ...fieldStyle }}
              />
              <button
                onClick={addCustomCrop}
                className="size-12 rounded-full flex items-center justify-center shrink-0"
                style={{ background: "var(--brand)" }}
              >
                <Plus size={16} color="#0a0a0a" />
              </button>
            </div>
          </div>

          {/* Harvest periods — card-based like Add Product variants. Always shown: the section is
              the answer to "when does this crop come off", and a "Before harvest season" reminder
              counts back from exactly this month and day. */}
          <div>
            <p className={labelCls} style={{ color: "var(--text-secondary)" }}>{t("settings.harvestPeriods")}</p>
            {loading ? (
              <p className="text-12" style={{ color: "var(--text-secondary)" }}>{t("common.loading")}</p>
            ) : settings.crops.length === 0 ? (
              <p className="text-12 leading-snug" style={{ color: "var(--text-secondary)" }}>
                {t("settings.harvestPeriods.empty")}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {settings.crops.map(crop => (
                  <div
                    key={crop.name}
                    className="rounded-[var(--radius-card)] p-4"
                    style={{ background: "var(--tone-card)" }}
                  >
                    {/* Crop name (editable) + delete */}
                    <div className="flex items-center justify-between mb-3">
                      <input
                        value={nameDrafts[crop.name] ?? crop.name}
                        onChange={(e) =>
                          setNameDrafts((prev) => ({ ...prev, [crop.name]: e.target.value }))
                        }
                        onBlur={(e) => commitRename(crop.name, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitRename(crop.name, (e.target as HTMLInputElement).value);
                          }
                        }}
                        aria-label={t("bizSettings.renameCrop")}
                        className="flex-1 h-12 px-4 text-14 font-semibold outline-none me-2 rounded-full"
                        style={{ ...fieldStyle }}
                      />
                      <button
                        onClick={() => setSettings(prev => ({
                          ...prev,
                          crops: prev.crops.filter(c => c.name !== crop.name),
                        }))}
                        className="size-8 rounded-full flex items-center justify-center"
                        style={{ background: "rgba(239,68,68,0.1)" }}
                      >
                        <Trash2 size={14} color="#ef4444" />
                      </button>
                    </div>

                    {/* Harvest month + day — chosen in our own picker, never the
                        OS/browser select popup, which cannot follow the theme. */}
                    <div className="flex gap-2">
                      <div className="flex-1">
                        <p className="text-10 font-medium mb-1" style={{ color: "var(--text-secondary)" }}>{t("settings.month")}</p>
                        <SelectorField
                          value={String(crop.harvestMonth)}
                          options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))}
                          placeholder={t("settings.month")}
                          title={t("settings.month")}
                          onChange={(v) => updateHarvestMonth(crop.name, parseInt(v))}
                          showTile={false}
                        />
                      </div>
                      <div className="w-[96px]">
                        <p className="text-10 font-medium mb-1" style={{ color: "var(--text-secondary)" }}>{t("common.day")}</p>
                        <SelectorField
                          value={String(crop.harvestDay)}
                          options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
                          placeholder={t("common.day")}
                          title={t("common.day")}
                          onChange={(v) => updateHarvestDay(crop.name, parseInt(v))}
                          showTile={false}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Save button */}
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full h-12 rounded-full text-14 font-bold transition-opacity active:opacity-80"
            style={{ background: "var(--brand)", color: "#0a0a0a" }}
          >
            {t("settings.saveBusinessSettings")}
          </button>
        </div>
      </div>
    </div>
  );
}
