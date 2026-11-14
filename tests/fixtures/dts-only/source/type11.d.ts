export type Join11<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join11<R, S>}` : "";
export type Sample11 = Join11<["a11", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample11: Sample11;
