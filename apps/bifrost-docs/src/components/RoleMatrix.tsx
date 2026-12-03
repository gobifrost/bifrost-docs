import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Minus } from "lucide-react";
import { BfDataTable, type BfDataColumn } from "@/components/bifrost/BfDataTable";
import { ROLE_COLUMNS, ROLE_NOTES, ROLE_ROWS, ROLE_SUMMARY, SUMMARY_COLUMNS, SUMMARY_NOTES, type RoleCell, type RoleRow, type SummaryRow } from "@/lib/roleMatrix";
import "./RoleMatrix.css";

function Cell({ value }: { value: RoleCell }) {
  if (value === true) return <Check size={15} className="role-matrix__yes" aria-label="Allowed" />;
  if (value === false) return <Minus size={15} className="role-matrix__no" aria-label="Not allowed" />;
  return <span className="role-matrix__limit">{value}</span>;
}

const summaryColumns: BfDataColumn<SummaryRow>[] = [
  { id: "role", header: "Role", cell: (row) => <span className="role-matrix__role"><strong>{row.role}</strong><small>{row.audience}</small></span>, width: "15%" },
  ...SUMMARY_COLUMNS.map((column, index): BfDataColumn<SummaryRow> => ({ id: column.id, header: column.label, cell: (row) => <Cell value={row.cells[index]} />, align: "center", clampLines: 0 })),
];

const detailColumns: BfDataColumn<RoleRow>[] = [
  { id: "action", header: "Permission", cell: (row) => <span className="role-matrix__action"><small>{row.group}</small>{row.action}</span>, clampLines: 0 },
  ...ROLE_COLUMNS.map((column, index): BfDataColumn<RoleRow> => ({
    id: column.id,
    header: <span className="role-matrix__head"><small>{column.audience}</small>{column.role}</span>,
    cell: (row) => <Cell value={row.cells[index]} />,
    align: "center",
    width: "10%",
  })),
];

/** Read-only summary of what each Docs role can do, with every permission one click away. */
export function RoleMatrix() {
  const [details, setDetails] = useState(false);
  return <section className="access-card role-matrix" aria-labelledby="role-matrix-heading">
    <header><h2 id="role-matrix-heading">Roles</h2></header>
    <BfDataTable<SummaryRow> className="role-matrix__table" ariaLabel="What each role can do" rows={ROLE_SUMMARY} columns={summaryColumns} getRowId={(row) => row.id} maxHeight="none" minWidth="760px" />
    <ul className="role-matrix__notes">{SUMMARY_NOTES.map((note) => <li key={note}>{note}</li>)}</ul>
    <button type="button" className="role-matrix__toggle" aria-expanded={details} onClick={() => setDetails(!details)}>
      {details ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}Every permission
    </button>
    {details && <>
      <BfDataTable<RoleRow> className="role-matrix__table" ariaLabel="Every permission by role" rows={ROLE_ROWS} columns={detailColumns} getRowId={(row) => row.action} maxHeight="none" minWidth="720px" />
      <ul className="role-matrix__notes">{ROLE_NOTES.map((note) => <li key={note}>{note}</li>)}</ul>
    </>}
  </section>;
}
