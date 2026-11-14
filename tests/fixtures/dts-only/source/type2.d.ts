export type Join2<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join2<R, S>}` : "";
export type Sample2 = Join2<["a2", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample2: Sample2;
