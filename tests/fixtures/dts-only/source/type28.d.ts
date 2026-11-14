export type Join28<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join28<R, S>}` : "";
export type Sample28 = Join28<["a28", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample28: Sample28;
