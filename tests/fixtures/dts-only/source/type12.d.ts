export type Join12<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join12<R, S>}` : "";
export type Sample12 = Join12<["a12", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample12: Sample12;
