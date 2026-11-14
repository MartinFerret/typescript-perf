export type Join10<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join10<R, S>}` : "";
export type Sample10 = Join10<["a10", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample10: Sample10;
