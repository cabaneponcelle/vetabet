import ExcelJS from "exceljs";
import { loadGardesReprenables, loadReprises } from "@/lib/gardes";
import { dateFr } from "@/lib/utils";

// Classeur Excel de la bourse aux gardes : une feuille pour ce qui reste à
// reprendre, une pour ce qui a déjà été repris (qui remplace qui, et quand).

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

function jourFr(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return JOURS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function momentFr(iso: string): string {
  const d = new Date(iso);
  return `${dateFr(d.toISOString().slice(0, 10))} ${d.toTimeString().slice(0, 5)}`;
}

// En-tête en gras sur fond clair, ligne figée et largeurs de colonnes : sans
// cela la feuille s'ouvre en colonnes de 8 caractères, illisible.
function habiller(feuille: ExcelJS.Worksheet, largeurs: number[]) {
  const entete = feuille.getRow(1);
  entete.font = { bold: true };
  entete.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF9" } };
  feuille.views = [{ state: "frozen", ySplit: 1 }];
  largeurs.forEach((l, i) => {
    feuille.getColumn(i + 1).width = l;
  });
}

export async function classeurAReprendre(tout: boolean): Promise<ExcelJS.Buffer> {
  const perimetre = tout ? { from: "2000-01-01" } : {};
  const [aReprendre, reprises] = await Promise.all([
    loadGardesReprenables(perimetre),
    loadReprises(perimetre),
  ]);

  const classeur = new ExcelJS.Workbook();
  classeur.creator = "Déiereklinik Planning";
  classeur.created = new Date();

  const f1 = classeur.addWorksheet("À reprendre");
  f1.addRow(["Date", "Jour", "Début", "Fin", "Activité", "Salle", "Titulaire", "Origine"]);
  for (const g of aReprendre) {
    f1.addRow([
      dateFr(g.date),
      jourFr(g.date),
      g.heureDebut,
      g.heureFin,
      g.activityNom ?? g.titre ?? "",
      g.roomNom ?? "",
      g.workerNom ?? "— créneau ouvert —",
      g.workerNom
        ? g.enConge
          ? "Congé"
          : "Libéré par le responsable"
        : "Créé par le responsable",
    ]);
  }
  habiller(f1, [12, 11, 8, 8, 26, 20, 18, 26]);

  const f2 = classeur.addWorksheet("Déjà repris");
  f2.addRow([
    "Date",
    "Jour",
    "Début",
    "Fin",
    "Activité",
    "Salle",
    "Repris par",
    "À la place de",
    "Repris le",
  ]);
  for (const r of reprises) {
    f2.addRow([
      dateFr(r.date),
      jourFr(r.date),
      r.heureDebut,
      r.heureFin,
      r.activityNom ?? r.titre ?? "",
      r.roomNom ?? "",
      r.repreneurNom ?? "",
      r.titulaireNom ?? "— créneau ouvert —",
      momentFr(r.repriseLe),
    ]);
  }
  habiller(f2, [12, 11, 8, 8, 26, 20, 18, 22, 18]);

  return classeur.xlsx.writeBuffer();
}
