import { Check, Minus } from "lucide-react";
import { BfDataTable, type BfDataColumn } from "@/components/bifrost/BfDataTable";
import { ROLE_COLUMNS, ROLE_NOTES, ROLE_ROWS, type RoleCell, type RoleRow } from "@/lib/roleMatrix";
import "./RoleMatrix.css";

function Cell({ value }: { value: RoleCell }) {
  if (value === true) return <Check size={15} className="role-matrix__yes" aria-label="Allowed" />;
  if (value === false) return <Minus size={15} className="role-matrix__no" aria-label="Not allowed" />;
  return <span className="role-matrix__limit">{value}</span>;
}

const columns: BfDataColumn<RoleRow>[] = [
  { id: "action", header: "Action", accessor: (row) => row.action, clampLines: 0 },
  ...ROLE_COLUMNS.map((column, index): BfDataColumn<RoleRow> => ({
    id: column.id,
    header: <span className="role-matrix__head"><small>{column.audience}</small>{column.role}</span>,
    cell: (row) => <Cell value={row.cells[index]} />,
    align: "center",
    width: "11%",
  })),
];

/** Read-only matrix of what each Docs role can do. */
export function RoleMatrix() {
  const groups = [...new Set(ROLE_ROWS.map((row) => row.group))];
  return <section className="access-card role-matrix" aria-labelledby="role-matrix-heading">
    <header><h2 id="role-matrix-heading">What each role can do</h2></header>
    {groups.map((group) => <BfDataTable<RoleRow>
      key={group}
      className="role-matrix__table"
      ariaLabel={`${group} permissions`}
      caption={group}
      toolbar={<h3 className="role-matrix__group">{group}</h3>}
      rows={ROLE_ROWS.filter((row) => row.group === group)}
      columns={columns}
      getRowId={(row) => row.action}
      maxHeight="none"
      minWidth="640px"
    />)}
    <ul className="role-matrix__notes">{ROLE_NOTES.map((note) => <li key={note}>{note}</li>)}</ul>
  </section>;
}
