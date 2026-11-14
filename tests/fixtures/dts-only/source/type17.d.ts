export type Join17<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join17<R, S>}` : "";
export type Sample17 = Join17<["a17", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample17: Sample17;
