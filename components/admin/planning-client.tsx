"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Plus,
  CopyPlus,
  DoorOpen,
  CalendarOff,
  CalendarDays,
  Table2,
  Columns3,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { PlanningCalendar } from "@/components/planning-calendar";
import { PlanningGrid } from "@/components/planning-grid";
import { PlanningDay } from "@/components/planning-day";
import { ActivityLegend } from "@/components/activity-legend";
import { ScheduleItemDialog, type DialogDefaults } from "@/components/schedule-item-dialog";
import { ConflictPanel } from "@/components/admin/conflict-panel";
import { PublishButton } from "@/components/admin/publish-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dateFr, dateLongFr, mondayOf, addDaysStr } from "@/lib/utils";
import type { ReferenceData } from "@/lib/reference";
import type { SerializedItem } from "@/lib/schedule";
import type { Conflict } from "@/lib/conflicts";

// Période chargée autour de la semaine regardée : une semaine avant, trois
// après. Assez large pour que les flèches ne déclenchent presque jamais de
// requête, assez étroite pour ne transférer qu'une fraction du planning.
function fenetreAutour(monday: string): { from: string; to: string } {
  return { from: addDaysStr(monday, -7), to: addDaysStr(monday, 20) };
}

function weekLabel(monday: string): string {
  const end = addDaysStr(monday, 6);
  const f = (s: string) => {
    const [, m, d] = s.split("-");
    return `${d}/${m}`;
  };
  return `Semaine du ${f(monday)} au ${f(end)}`;
}

export function PlanningClient({ reference }: { reference: ReferenceData }) {
  const [items, setItems] = useState<SerializedItem[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SerializedItem | null>(null);
  const [defaults, setDefaults] = useState<DialogDefaults | undefined>();
  const [workerId, setWorkerId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [activityId, setActivityId] = useState("");
  // Une seule date de navigation : la vue « Jour » l'utilise telle quelle, les
  // vues « semaine » se calent sur le lundi correspondant.
  const [viewDate, setViewDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [view, setView] = useState<"jour" | "grille" | "calendrier">("jour");
  const [lastPub, setLastPub] = useState<string | null>(null);
  const [aPublier, setAPublier] = useState(0);
  const [dupOpen, setDupOpen] = useState(false);
  const [ferieOpen, setFerieOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fenetre, setFenetre] = useState(() =>
    fenetreAutour(mondayOf(new Date().toISOString().slice(0, 10))),
  );
  const dernierChargement = useRef(0);

  const refresh = useCallback(async () => {
    // On ne charge que la fenêtre affichée : le planning complet, c'est 2000+
    // créneaux à transférer et à parcourir pour en montrer une semaine.
    const params = new URLSearchParams({ status: "DRAFT", from: fenetre.from, to: fenetre.to });
    if (workerId) params.set("workerId", workerId);
    if (roomId) params.set("roomId", roomId);
    const [itemsRes, confRes, pendingRes] = await Promise.all([
      fetch(`/api/schedule-items?${params}`),
      fetch("/api/conflicts"),
      fetch("/api/schedule/pending"),
    ]);
    if (itemsRes.ok) setItems(await itemsRes.json());
    if (confRes.ok) setConflicts(await confRes.json());
    if (pendingRes.ok) {
      const p = await pendingRes.json();
      setLastPub(p.derniere_publication ?? null);
      setAPublier(p.aPublier ?? 0);
    }
    dernierChargement.current = Date.now();
  }, [workerId, roomId, fenetre]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // La fenêtre suit la navigation, mais large : passer d'une semaine à l'autre
  // ne redemande rien tant qu'on reste dedans.
  useEffect(() => {
    const lundi = mondayOf(viewDate);
    if (lundi < fenetre.from || lundi > fenetre.to) setFenetre(fenetreAutour(lundi));
  }, [viewDate, fenetre]);

  // Une page laissée ouverte affichait indéfiniment l'état du moment où elle
  // avait été chargée : incohérences déjà corrigées, date de publication
  // dépassée, bouton « Publier » grisé à tort. On recharge quand l'onglet
  // redevient actif — mais pas à chaque aller-retour : un simple passage par
  // une autre fenêtre ne justifie pas de tout redemander.
  useEffect(() => {
    function onFocus() {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - dernierChargement.current < 30_000) return;
      refresh();
    }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh]);

  // Filtre par activité (côté client) + détection de modifications non publiées.
  const shownItems = activityId ? items.filter((i) => i.activityId === activityId) : items;
  const hasUnpublished = aPublier > 0;
  const viewMonday = mondayOf(viewDate);

  // Colonnes de la vue « Jour » : tous les vétos actifs, ou celui du filtre.
  const dayColumns = reference.workers
    .filter((w) => w.actif !== false && (!workerId || w.id === workerId))
    .map((w) => ({ id: w.id, nom: w.label }));

  function openNew(d?: DialogDefaults) {
    setEditing(null);
    setDefaults(d);
    setDialogOpen(true);
  }
  function openEdit(it: SerializedItem) {
    setEditing(it);
    setDefaults(undefined);
    setDialogOpen(true);
  }

  async function assignRooms() {
    setBusy(true);
    try {
      const res = await fetch("/api/schedule/assign-rooms", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Erreur");
      alert(`Salles de consultation attribuées : ${j.assigned} créneau(x)${j.impossible ? `, ${j.impossible} sans salle libre` : ""}.`);
      refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold">Planning global</h1>
            <p className="text-sm text-muted-foreground">
              Brouillon · cliquez une plage pour ajouter, un créneau pour modifier.
            </p>
          </div>
          <Button onClick={() => openNew()}>
            <Plus className="h-4 w-4" /> Ajouter
          </Button>
        </div>

        {/* Filtres + actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-md border border-border">
            <button
              onClick={() => setView("jour")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm ${view === "jour" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
            >
              <Columns3 className="h-4 w-4" /> Jour
            </button>
            <button
              onClick={() => setView("grille")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm ${view === "grille" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
            >
              <Table2 className="h-4 w-4" /> Semaine
            </button>
            <button
              onClick={() => setView("calendrier")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm ${view === "calendrier" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
            >
              <CalendarDays className="h-4 w-4" /> Calendrier
            </button>
          </div>
          <Select className="w-44" value={workerId} onChange={(e) => setWorkerId(e.target.value)}>
            <option value="">Tous les travailleurs</option>
            {reference.workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </Select>
          <Select className="w-44" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">Toutes les salles</option>
            {reference.rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
          <Select className="w-44" value={activityId} onChange={(e) => setActivityId(e.target.value)}>
            <option value="">Toutes les activités</option>
            {reference.activities.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </Select>
          <Button variant="outline" onClick={() => setDupOpen(true)}>
            <CopyPlus className="h-4 w-4" /> Dupliquer la semaine
          </Button>
          <Button variant="outline" onClick={assignRooms} disabled={busy}>
            <DoorOpen className="h-4 w-4" /> Attribuer salles consult
          </Button>
          <Button variant="outline" onClick={() => setFerieOpen(true)}>
            <CalendarOff className="h-4 w-4" /> Jour férié
          </Button>
        </div>

        <ActivityLegend activities={reference.activities} />

        <Card>
          <CardContent>
            {view === "calendrier" ? (
              <PlanningCalendar
                items={shownItems}
                onSelectSlot={openNew}
                onEventClick={openEdit}
                onDatesSet={(s) => setViewDate(s)}
              />
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon"
                      title={view === "jour" ? "Jour précédent" : "Semaine précédente"}
                      onClick={() => setViewDate(addDaysStr(viewDate, view === "jour" ? -1 : -7))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setViewDate(new Date().toISOString().slice(0, 10))}
                    >
                      Aujourd&apos;hui
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      title={view === "jour" ? "Jour suivant" : "Semaine suivante"}
                      onClick={() => setViewDate(addDaysStr(viewDate, view === "jour" ? 1 : 7))}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                    {/* Saut direct à une date : indispensable pour atteindre une
                        semaine éloignée sans cliquer semaine par semaine. */}
                    <Input
                      type="date"
                      className="ml-2 h-8 w-36"
                      title="Aller à une date"
                      value={viewDate}
                      onChange={(e) => e.target.value && setViewDate(e.target.value)}
                    />
                  </div>
                  <div className="text-sm font-semibold">
                    {view === "jour" ? dateLongFr(viewDate) : weekLabel(viewMonday)}
                  </div>
                </div>
                {view === "jour" ? (
                  <PlanningDay
                    items={shownItems}
                    date={viewDate}
                    workers={dayColumns}
                    onEventClick={openEdit}
                    onSlotClick={(d) => openNew(d)}
                  />
                ) : (
                  <PlanningGrid
                    items={shownItems}
                    weekMonday={viewMonday}
                    ordre={reference.workers.map((w) => w.id)}
                    onEventClick={openEdit}
                  />
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <PublishButton
          conflicts={conflicts}
          onPublished={refresh}
          lastPublication={lastPub}
          hasUnpublished={hasUnpublished}
        />
        <ConflictPanel conflicts={conflicts} compact />
      </div>

      <ScheduleItemDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSaved={refresh}
        reference={reference}
        item={editing}
        defaults={defaults}
      />

      {ferieOpen && (
        <JourFerieDialog
          date={viewDate}
          items={items}
          onClose={() => setFerieOpen(false)}
          onDone={() => {
            setFerieOpen(false);
            refresh();
          }}
        />
      )}

      {dupOpen && (
        <DuplicateDialog
          sourceMonday={viewMonday}
          onClose={() => setDupOpen(false)}
          onDone={() => {
            setDupOpen(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}

// Vide une journée d'un coup : un jour férié, personne ne travaille, et
// décocher les plages une par une prenait plus de temps que de les créer.
// Les blocs « Congé » restent : ils appartiennent aux congés approuvés.
function JourFerieDialog({
  date,
  items,
  onClose,
  onDone,
}: {
  date: string;
  items: SerializedItem[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [jour, setJour] = useState(date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Estimation à partir de la fenêtre déjà chargée (le serveur fait foi).
  const duJour = items.filter((i) => i.date === jour);
  const aVider = duJour.filter((i) => i.activityNom !== "Congé").length;
  const conges = duJour.length - aVider;

  async function run() {
    if (
      !confirm(
        `Vider le ${dateFr(jour)} : ${aVider} créneau(x) seront supprimés du brouillon. Continuer ?`,
      )
    )
      return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/schedule/jour-ferie", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: jour }),
    });
    const j = await res.json();
    if (!res.ok) {
      setError(j.error ?? "Erreur");
      setBusy(false);
      return;
    }
    alert(
      `${j.supprimes} créneau(x) supprimé(s)${j.congesConserves ? `, ${j.congesConserves} bloc(s) « Congé » conservé(s)` : ""}.`,
    );
    onDone();
  }

  return (
    <Dialog open onClose={onClose} title="Jour férié — vider la journée">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Supprime d&apos;un coup tous les créneaux du brouillon pour la date choisie. Les blocs
          « Congé » sont conservés.
        </p>
        <div>
          <Label>Date</Label>
          <Input type="date" value={jour} onChange={(e) => setJour(e.target.value)} />
        </div>
        <p>
          <strong>{aVider}</strong> créneau(x) à supprimer d&apos;après la vue actuelle
          {conges > 0 ? ` · ${conges} bloc(s) « Congé » conservé(s)` : ""}.
        </p>
        {error && <p className="text-danger">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button variant="danger" onClick={run} disabled={busy}>
            {busy ? "Suppression…" : "Vider la journée"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function DuplicateDialog({
  sourceMonday,
  onClose,
  onDone,
}: {
  sourceMonday: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [count, setCount] = useState(3);
  const [replace, setReplace] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/schedule/duplicate-week", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceMonday, count, replace }),
    });
    const j = await res.json();
    if (!res.ok) {
      setError(j.error ?? "Erreur");
      setBusy(false);
      return;
    }
    onDone();
  }

  return (
    <Dialog open onClose={onClose} title="Dupliquer la semaine">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Copie la semaine du <strong>{dateFr(sourceMonday)}</strong> (lundi → dimanche) vers les
          semaines suivantes. Pratique pour un roulement.
        </p>
        <div>
          <Label>Nombre de semaines suivantes à remplir</Label>
          <Input
            type="number"
            min={1}
            max={12}
            value={count}
            onChange={(e) => setCount(Math.min(12, Math.max(1, Number(e.target.value))))}
          />
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          Remplacer les créneaux existants des semaines cibles
        </label>
        {error && <p className="text-danger">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button onClick={run} disabled={busy}>
            {busy ? "Duplication…" : "Dupliquer"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
