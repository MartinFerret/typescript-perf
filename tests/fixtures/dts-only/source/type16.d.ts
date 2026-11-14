export type Join16<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join16<R, S>}` : "";
export type Sample16 = Join16<["a16", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample16: Sample16;
