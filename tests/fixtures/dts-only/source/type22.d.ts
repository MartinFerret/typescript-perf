export type Join22<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join22<R, S>}` : "";
export type Sample22 = Join22<["a22", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample22: Sample22;
