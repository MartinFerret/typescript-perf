export type Join26<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join26<R, S>}` : "";
export type Sample26 = Join26<["a26", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample26: Sample26;
