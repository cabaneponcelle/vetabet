"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Repeat, Trash2, Undo2, RefreshCw, Plus, FileSpreadsheet, UserPlus } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dateFr, addDaysStr } from "@/lib/utils";
import type { ReferenceData } from "@/lib/reference";
import type { GardeReprenable } from "@/lib/gardes";

const OUVERT = "Créneau ouvert"; // libellé des créneaux sans titulaire

// Écran RH de la bourse aux gardes : tout ce qui a quitté le planning d'une
// personne en congé atterrit ici. Deux issues possibles pour chaque ligne —
// un collègue la reprend (onglet Gardes), ou la RH la retire parce que ce
// créneau n'a tout simplement pas lieu d'être pendant l'absence.
export function AReprendreClient({ reference }: { reference: ReferenceData }) {
  const [items, setItems] = useState<GardeReprenable[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [travailleur, setTravailleur] = useState("");
  const [activite, setActivite] = useState("");
  const [tout, setTout] = useState(false); // inclure les dates passées
  const [nouveauOuvert, setNouveauOuvert] = useState(false);
  // Créneaux à attribuer : la sélection, ou la seule ligne cliquée.
  const [aAttribuer, setAAttribuer] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/a-reprendre${tout ? "?tout=1" : ""}`);
    setItems(res.ok ? await res.json() : []);
    setSel(new Set());
  }, [tout]);
  useEffect(() => {
    load();
  }, [load]);

  const travailleurs = useMemo(
    () =>
      [...new Set((items ?? []).map((i) => i.workerNom ?? OUVERT))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [items],
  );
  const activites = useMemo(
    () =>
      [...new Set((items ?? []).map((i) => i.activityNom ?? i.titre ?? "Sans activité"))].sort(
        (a, b) => a.localeCompare(b),
      ),
    [items],
  );

  const shown = useMemo(
    () =>
      (items ?? []).filter(
        (i) =>
          (!travailleur || (i.workerNom ?? OUVERT) === travailleur) &&
          (!activite || (i.activityNom ?? i.titre ?? "Sans activité") === activite),
      ),
    [items, travailleur, activite],
  );

  function toggle(id: string) {
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  const tousCoches = shown.length > 0 && shown.every((i) => sel.has(i.id));
  function toggleTout() {
    setSel(tousCoches ? new Set() : new Set(shown.map((i) => i.id)));
  }

  async function agir(ids: string[], action: "supprimer" | "rendre") {
    if (ids.length === 0) return;
    const verbe =
      action === "supprimer"
        ? `Supprimer définitivement ${ids.length} créneau(x) du planning ?`
        : `Rendre ${ids.length} créneau(x) à leur titulaire (ils sortent de la liste) ?`;
    if (!confirm(verbe)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/a-reprendre", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, action }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Erreur");
      setMsg(
        action === "supprimer"
          ? `${j.traites} créneau(x) supprimé(s).`
          : `${j.traites} créneau(x) rendu(s) à leur titulaire.`,
      );
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Repeat className="h-5 w-5 text-primary" /> Créneaux à reprendre
          </h1>
          <p className="text-sm text-muted-foreground">
            Sortis du planning de leur titulaire (congé), proposés à l&apos;équipe dans
            l&apos;onglet Gardes. Retirez ceux qui n&apos;ont pas à être repris.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            title="Classeur Excel : ce qui reste à reprendre, et ce qui a déjà été repris"
            onClick={() => {
              // Téléchargement direct : l'en-tête Content-Disposition fait le
              // reste, la page ne bouge pas.
              window.location.href = "/api/a-reprendre/export" + (tout ? "?tout=1" : "");
            }}
          >
            <FileSpreadsheet className="h-4 w-4" /> Exporter en Excel
          </Button>
          <Button variant="outline" onClick={load} disabled={busy}>
            <RefreshCw className="h-4 w-4" /> Actualiser
          </Button>
          <Button onClick={() => setNouveauOuvert(true)}>
            <Plus className="h-4 w-4" /> Créer une plage
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          className="w-52"
          value={travailleur}
          onChange={(e) => setTravailleur(e.target.value)}
        >
          <option value="">Tous les titulaires</option>
          {travailleurs.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
        <Select className="w-56" value={activite} onChange={(e) => setActivite(e.target.value)}>
          <option value="">Toutes les activités</option>
          {activites.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={tout} onChange={(e) => setTout(e.target.checked)} />
          Inclure les dates passées
        </label>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {sel.size > 0 ? `${sel.size} sélectionné(s)` : `${shown.length} créneau(x)`}
          </span>
          <Button
            size="sm"
            disabled={busy || sel.size === 0}
            onClick={() => setAAttribuer([...sel])}
          >
            <UserPlus className="h-4 w-4" /> Attribuer à…
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || sel.size === 0}
            onClick={() => agir([...sel], "rendre")}
          >
            <Undo2 className="h-4 w-4" /> Rendre au titulaire
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={busy || sel.size === 0}
            onClick={() => agir([...sel], "supprimer")}
          >
            <Trash2 className="h-4 w-4" /> Supprimer
          </Button>
        </div>
      </div>

      {msg && (
        <p className="whitespace-pre-line rounded-md bg-muted px-3 py-2 text-sm">{msg}</p>
      )}

      <Card>
        <CardContent className="p-0">
          {items === null ? (
            <p className="p-6 text-sm text-muted-foreground">Chargement…</p>
          ) : shown.length === 0 ? (
            <p className="p-10 text-center text-sm text-muted-foreground">
              Aucun créneau à reprendre.
            </p>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH className="w-8">
                    <input type="checkbox" checked={tousCoches} onChange={toggleTout} />
                  </TH>
                  <TH>Date</TH>
                  <TH>Horaire</TH>
                  <TH>Activité</TH>
                  <TH>Titulaire</TH>
                  <TH>Salle</TH>
                  <TH className="text-right">Actions</TH>
                </TR>
              </THead>
              <TBody>
                {shown.map((g) => (
                  <TR key={g.id}>
                    <TD>
                      <input
                        type="checkbox"
                        checked={sel.has(g.id)}
                        onChange={() => toggle(g.id)}
                      />
                    </TD>
                    <TD className="whitespace-nowrap">{dateFr(g.date)}</TD>
                    <TD className="whitespace-nowrap">
                      {g.heureDebut}–{g.heureFin}
                    </TD>
                    <TD>
                      <span className="flex items-center gap-2">
                        <span
                          className="inline-block h-3 w-3 shrink-0 rounded-sm"
                          style={{ backgroundColor: g.activityCouleur || "#94a3b8" }}
                        />
                        {g.activityNom ?? g.titre ?? "—"}
                      </span>
                    </TD>
                    <TD className="whitespace-nowrap">
                      {g.workerNom ? (
                        <>
                          {g.workerNom}{" "}
                          {!g.enConge && <Badge variant="warning">libéré à la main</Badge>}
                        </>
                      ) : (
                        <Badge variant="primary">créneau ouvert</Badge>
                      )}
                    </TD>
                    <TD className="text-xs text-muted-foreground">{g.roomNom ?? "—"}</TD>
                    <TD>
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          title="Attribuer ce créneau à un vétérinaire"
                          disabled={busy}
                          onClick={() => setAAttribuer([g.id])}
                        >
                          <UserPlus className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          title="Rendre ce créneau à son titulaire"
                          disabled={busy}
                          onClick={() => agir([g.id], "rendre")}
                        >
                          <Undo2 className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          title="Supprimer ce créneau du planning"
                          disabled={busy}
                          onClick={() => agir([g.id], "supprimer")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {aAttribuer && (
        <AttribuerDialog
          reference={reference}
          ids={aAttribuer}
          onClose={() => setAAttribuer(null)}
          onDone={(texte) => {
            setAAttribuer(null);
            setMsg(texte);
            load();
          }}
        />
      )}

      {nouveauOuvert && (
        <NouvellePlageDialog
          reference={reference}
          onClose={() => setNouveauOuvert(false)}
          onDone={(n) => {
            setNouveauOuvert(false);
            setMsg(`${n} plage(s) ajoutée(s) à la liste.`);
            load();
          }}
        />
      )}
    </div>
  );
}

// La RH désigne elle-même qui reprend, sans attendre qu'un volontaire se
// manifeste dans l'onglet Gardes. Le créneau part dans le planning de la
// personne — brouillon et planning publié — avec la trace de la reprise.
function AttribuerDialog({
  reference,
  ids,
  onClose,
  onDone,
}: {
  reference: ReferenceData;
  ids: string[];
  onClose: () => void;
  onDone: (texte: string) => void;
}) {
  const [workerId, setWorkerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refus, setRefus] = useState<{ date: string; heure: string; motif: string }[]>([]);

  async function run() {
    if (!workerId) {
      setError("Choisissez un vétérinaire.");
      return;
    }
    setBusy(true);
    setError(null);
    setRefus([]);
    try {
      const res = await fetch("/api/a-reprendre", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, action: "attribuer", workerId }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Erreur");
      if (j.traites === 0) {
        setRefus(j.refus ?? []);
        setError("Aucun créneau n'a pu être attribué.");
        setBusy(false);
        return;
      }
      type Refus = { date: string; heure: string; motif: string };
      const ecartes: Refus[] = j.refus ?? [];
      onDone(
        `${j.traites} créneau(x) attribué(s) à ${j.nom}.` +
          (ecartes.length > 0
            ? "\nÉcartés :\n" +
              ecartes.map((r) => `  • ${dateFr(r.date)} ${r.heure} — ${r.motif}`).join("\n")
            : ""),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur");
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title="Attribuer le créneau">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          {ids.length > 1
            ? `Les ${ids.length} créneaux sélectionnés passent dans le planning de la personne choisie,`
            : "Le créneau passe dans le planning de la personne choisie,"}{" "}
          tout de suite et aussi dans le planning publié.
        </p>

        <div>
          <Label>Vétérinaire</Label>
          <Select value={workerId} onChange={(e) => setWorkerId(e.target.value)}>
            <option value="">— Choisir —</option>
            {reference.workers
              .filter((w) => w.actif !== false)
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
          </Select>
        </div>

        <p className="text-muted-foreground">
          Une journée de congé ou un créneau déjà tenu à la même heure bloque
          l&apos;attribution : ces lignes sont laissées de côté et listées ici.
        </p>

        {refus.length > 0 && (
          <ul className="space-y-1 rounded-md bg-muted px-3 py-2">
            {refus.map((r, i) => (
              <li key={i}>
                {dateFr(r.date)} {r.heure} — {r.motif}
              </li>
            ))}
          </ul>
        )}

        {error && <p className="text-danger">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button onClick={run} disabled={busy || !workerId}>
            {busy ? "Attribution…" : "Attribuer"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// Ajout d'une plage directement dans la bourse : un renfort (urgences en plus
// un soir), ou le service d'un vétérinaire parti que personne ne reprend
// encore. Le titulaire est facultatif — sans lui, le créneau est « ouvert ».
function NouvellePlageDialog({
  reference,
  onClose,
  onDone,
}: {
  reference: ReferenceData;
  onClose: () => void;
  onDone: (n: number) => void;
}) {
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    date: aujourdhui,
    jusquau: "",
    heureDebut: "09:00",
    heureFin: "12:00",
    activityId: "",
    roomId: "",
    workerId: "",
    titre: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof typeof form>(k: K, v: string) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  // Une plage par journée de la période (vide = la seule date de début).
  const jours: string[] = [];
  if (form.date) {
    const fin = form.jusquau && form.jusquau >= form.date ? form.jusquau : form.date;
    for (let d = form.date; d <= fin; d = addDaysStr(d, 1)) jours.push(d);
  }

  async function run() {
    if (jours.length === 0) {
      setError("Date manquante.");
      return;
    }
    if (form.heureFin <= form.heureDebut) {
      setError("L'heure de fin doit être après l'heure de début.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      for (const date of jours) {
        const res = await fetch("/api/schedule-items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date,
            heureDebut: form.heureDebut,
            heureFin: form.heureFin,
            activityId: form.activityId || null,
            roomId: form.roomId || null,
            workerId: form.workerId || null,
            titre: form.titre || null,
            aReprendre: true,
          }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.error ?? "Erreur lors de la création");
        }
      }
      onDone(jours.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur");
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title="Créer une plage à reprendre">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          La plage part directement dans l&apos;onglet Gardes, où n&apos;importe qui peut la
          prendre. Laissez le titulaire vide pour un créneau ouvert (renfort, poste d&apos;un
          vétérinaire parti).
        </p>

        <div>
          <Label>Type d&apos;activité</Label>
          <Select value={form.activityId} onChange={(e) => set("activityId", e.target.value)}>
            <option value="">— Aucune —</option>
            {reference.activities.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Du</Label>
            <Input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} />
          </div>
          <div>
            <Label>Jusqu&apos;au (facultatif)</Label>
            <Input
              type="date"
              value={form.jusquau}
              onChange={(e) => set("jusquau", e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Début</Label>
            <Input
              type="time"
              value={form.heureDebut}
              onChange={(e) => set("heureDebut", e.target.value)}
            />
          </div>
          <div>
            <Label>Fin</Label>
            <Input
              type="time"
              value={form.heureFin}
              onChange={(e) => set("heureFin", e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Titulaire (facultatif)</Label>
            <Select value={form.workerId} onChange={(e) => set("workerId", e.target.value)}>
              <option value="">— Créneau ouvert —</option>
              {reference.workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                  {w.actif === false ? " (inactif)" : ""}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Salle (facultatif)</Label>
            <Select value={form.roomId} onChange={(e) => set("roomId", e.target.value)}>
              <option value="">— Aucune —</option>
              {reference.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div>
          <Label>Précision (facultatif)</Label>
          <Input
            value={form.titre}
            onChange={(e) => set("titre", e.target.value)}
            placeholder="Ex. Renfort urgences"
          />
        </div>

        <p className="text-muted-foreground">
          {jours.length > 1
            ? `${jours.length} plages seront créées, une par jour du ${dateFr(jours[0])} au ${dateFr(jours[jours.length - 1])}.`
            : `1 plage le ${form.date ? dateFr(form.date) : "—"}.`}
        </p>

        {error && <p className="text-danger">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button onClick={run} disabled={busy}>
            {busy ? "Création…" : "Créer"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
