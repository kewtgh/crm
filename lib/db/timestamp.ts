import pg from "pg";

/** Keep PostgreSQL microseconds: Date serialisation loses optimistic-lock precision. */
export function databaseTimestamp(value: string): string {
  return value.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
}

export const preciseTimestampTypes = {
  getTypeParser(oid: number, format?: "text" | "binary") {
    if (oid === 1184 && format !== "binary") return databaseTimestamp;
    return pg.types.getTypeParser(oid, format);
  },
};

/** Preserve PostgreSQL DATE as the recorded calendar day when a read contract uses date-only fields. */
export const dateOnlyDatabaseTypes = {
  getTypeParser(oid: number, format?: "text" | "binary") {
    if (oid === 1082 && format !== "binary") return (value: string) => value;
    return preciseTimestampTypes.getTypeParser(oid, format);
  },
};
