export type Join7<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join7<R, S>}` : "";
export type Sample7 = Join7<["a7", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample7: Sample7;
