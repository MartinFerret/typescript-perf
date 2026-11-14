export type Join25<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join25<R, S>}` : "";
export type Sample25 = Join25<["a25", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample25: Sample25;
