export interface XmlEntityDeclaration {
    name: string;
    isParameter: boolean;
    kind: "internal" | "external";
    value?: string;
    systemId?: string;
    publicId?: string;
}
export interface XmlDeclarationInspection {
    hasDoctype: boolean;
    hasEntityDeclaration: boolean;
    entities: XmlEntityDeclaration[];
}
export interface ParseBasicXmlOptions {
    entityValues?: Record<string, string>;
}
export interface ParsedXmlSummary {
    rootElement: string | null;
    elementCount: number;
    elementNames: string[];
    hasXmlDeclaration: boolean;
    hasDoctype: boolean;
    hasEntityDeclaration: boolean;
    entityDeclarations: XmlEntityDeclaration[];
    fields: Record<string, string | string[]>;
    paths: Record<string, string | string[]>;
}
const MAX_ELEMENTS = 5000;
const MAX_FIELD_VALUE_CHARS = 4096;
const MAX_ENTITY_DECLARATIONS = 32;
function decodeXmlEntities(input: string, customEntities?: Record<string, string>): string {
    return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_][\w.-]*);/g, (match, entity: string) => {
        switch (entity) {
            case "amp":
                return "&";
            case "lt":
                return "<";
            case "gt":
                return ">";
            case "quot":
                return '"';
            case "apos":
                return "'";
            default: {
                if (entity.startsWith("#x") || entity.startsWith("#X")) {
                    const code = Number.parseInt(entity.slice(2), 16);
                    if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
                        return String.fromCodePoint(code);
                    }
                }
                else if (entity.startsWith("#")) {
                    const code = Number.parseInt(entity.slice(1), 10);
                    if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
                        return String.fromCodePoint(code);
                    }
                }
                else if (customEntities &&
                    Object.prototype.hasOwnProperty.call(customEntities, entity)) {
                    return customEntities[entity];
                }
                return match;
            }
        }
    });
}
function appendFieldValue(target: Record<string, string | string[]>, key: string, rawValue: string): void {
    const value = rawValue.length > MAX_FIELD_VALUE_CHARS
        ? rawValue.slice(0, MAX_FIELD_VALUE_CHARS)
        : rawValue;
    const existing = target[key];
    if (existing === undefined) {
        target[key] = value;
    }
    else if (Array.isArray(existing)) {
        existing.push(value);
    }
    else {
        target[key] = [existing, value];
    }
}
interface StackFrame {
    name: string;
    hasChildElement: boolean;
    textChunks: string[];
}
function findTagEnd(xml: string, startIndex: number): number {
    let quote: '"' | "'" | null = null;
    for (let i = startIndex; i < xml.length; i += 1) {
        const ch = xml[i];
        if (quote !== null) {
            if (ch === quote) {
                quote = null;
            }
        }
        else if (ch === '"' || ch === "'") {
            quote = ch;
        }
        else if (ch === ">") {
            return i;
        }
    }
    return -1;
}
function findDoctypeEnd(xml: string, startIndex: number): number {
    let quote: '"' | "'" | null = null;
    let bracketDepth = 0;
    for (let i = startIndex; i < xml.length; i += 1) {
        const ch = xml[i];
        if (quote !== null) {
            if (ch === quote) {
                quote = null;
            }
        }
        else if (ch === '"' || ch === "'") {
            quote = ch;
        }
        else if (ch === "[") {
            bracketDepth += 1;
        }
        else if (ch === "]" && bracketDepth > 0) {
            bracketDepth -= 1;
        }
        else if (ch === ">" && bracketDepth === 0) {
            return i;
        }
    }
    return -1;
}
function parseSingleEntityDeclaration(decl: string): XmlEntityDeclaration | null {
    const systemMatch = /^<!ENTITY\s+(?:(%)\s+)?([A-Za-z_][\w.-]*)\s+SYSTEM\s+(?:"([^"]*)"|'([^']*)')\s*>$/i.exec(decl);
    if (systemMatch) {
        return {
            name: systemMatch[2],
            isParameter: Boolean(systemMatch[1]),
            kind: "external",
            systemId: systemMatch[3] ?? systemMatch[4] ?? "",
        };
    }
    const publicMatch = /^<!ENTITY\s+(?:(%)\s+)?([A-Za-z_][\w.-]*)\s+PUBLIC\s+(?:"([^"]*)"|'([^']*)')\s+(?:"([^"]*)"|'([^']*)')\s*>$/i.exec(decl);
    if (publicMatch) {
        return {
            name: publicMatch[2],
            isParameter: Boolean(publicMatch[1]),
            kind: "external",
            publicId: publicMatch[3] ?? publicMatch[4] ?? "",
            systemId: publicMatch[5] ?? publicMatch[6] ?? "",
        };
    }
    const internalMatch = /^<!ENTITY\s+(?:(%)\s+)?([A-Za-z_][\w.-]*)\s+(?:"([\s\S]*?)"|'([\s\S]*?)')\s*>$/i.exec(decl);
    if (internalMatch) {
        return {
            name: internalMatch[2],
            isParameter: Boolean(internalMatch[1]),
            kind: "internal",
            value: internalMatch[3] ?? internalMatch[4] ?? "",
        };
    }
    return null;
}
function extractEntityDeclarationsFromSlice(rawSlice: string, target: XmlEntityDeclaration[]): void {
    const cleaned = rawSlice.replace(/<!--[\s\S]*?-->/g, "");
    let cursor = 0;
    while (cursor < cleaned.length && target.length < MAX_ENTITY_DECLARATIONS) {
        const startIdx = cleaned.slice(cursor).search(/<!ENTITY\b/i);
        if (startIdx === -1) {
            break;
        }
        const entityStart = cursor + startIdx;
        const entityEnd = findTagEnd(cleaned, entityStart + 8);
        if (entityEnd === -1) {
            break;
        }
        const decl = cleaned.slice(entityStart, entityEnd + 1).trim();
        const parsed = parseSingleEntityDeclaration(decl);
        if (parsed) {
            target.push(parsed);
        }
        cursor = entityEnd + 1;
    }
}
export function inspectXmlDeclarations(xmlInput: string): XmlDeclarationInspection {
    const xml = xmlInput.trim();
    const entities: XmlEntityDeclaration[] = [];
    let hasDoctype = false;
    let hasEntityDeclaration = false;
    let cursor = 0;
    while (cursor < xml.length) {
        const ltIndex = xml.indexOf("<", cursor);
        if (ltIndex === -1) {
            break;
        }
        if (xml.startsWith("<!--", ltIndex)) {
            const endComment = xml.indexOf("-->", ltIndex + 4);
            cursor = endComment === -1 ? xml.length : endComment + 3;
            continue;
        }
        if (xml.startsWith("<![CDATA[", ltIndex)) {
            const endCdata = xml.indexOf("]]>", ltIndex + 9);
            cursor = endCdata === -1 ? xml.length : endCdata + 3;
            continue;
        }
        if (xml.startsWith("<?", ltIndex)) {
            const endPi = xml.indexOf("?>", ltIndex + 2);
            cursor = endPi === -1 ? xml.length : endPi + 2;
            continue;
        }
        if (/^<!DOCTYPE\b/i.test(xml.slice(ltIndex, ltIndex + 12))) {
            hasDoctype = true;
            const endDoctype = findDoctypeEnd(xml, ltIndex + 9);
            const slice = xml.slice(ltIndex, endDoctype === -1 ? xml.length : endDoctype + 1);
            if (/<!ENTITY\b/i.test(slice)) {
                hasEntityDeclaration = true;
                extractEntityDeclarationsFromSlice(slice, entities);
            }
            cursor = endDoctype === -1 ? xml.length : endDoctype + 1;
            continue;
        }
        if (xml.startsWith("<!", ltIndex)) {
            const endDecl = findTagEnd(xml, ltIndex + 2);
            const decl = xml.slice(ltIndex, endDecl === -1 ? xml.length : endDecl + 1);
            if (/<!ENTITY\b/i.test(decl)) {
                hasEntityDeclaration = true;
                extractEntityDeclarationsFromSlice(decl, entities);
            }
            cursor = endDecl === -1 ? xml.length : endDecl + 1;
            continue;
        }
        const gtIndex = findTagEnd(xml, ltIndex + 1);
        if (gtIndex === -1) {
            break;
        }
        cursor = gtIndex + 1;
    }
    return {
        hasDoctype,
        hasEntityDeclaration,
        entities,
    };
}
export function parseBasicXml(xmlInput: string, options?: ParseBasicXmlOptions): ParsedXmlSummary {
    const xml = xmlInput.trim();
    const fields: Record<string, string | string[]> = {};
    const paths: Record<string, string | string[]> = {};
    const entityDeclarations: XmlEntityDeclaration[] = [];
    const seenNames = new Set<string>();
    const stack: StackFrame[] = [];
    const customEntities = options?.entityValues;
    let rootElement: string | null = null;
    let elementCount = 0;
    let hasXmlDeclaration = false;
    let hasDoctype = false;
    let hasEntityDeclaration = false;
    let cursor = 0;
    while (cursor < xml.length && elementCount < MAX_ELEMENTS) {
        const ltIndex = xml.indexOf("<", cursor);
        if (ltIndex === -1) {
            if (stack.length > 0) {
                stack[stack.length - 1].textChunks.push(decodeXmlEntities(xml.slice(cursor), customEntities));
            }
            break;
        }
        if (ltIndex > cursor && stack.length > 0) {
            stack[stack.length - 1].textChunks.push(decodeXmlEntities(xml.slice(cursor, ltIndex), customEntities));
        }
        if (xml.startsWith("<!--", ltIndex)) {
            const endComment = xml.indexOf("-->", ltIndex + 4);
            cursor = endComment === -1 ? xml.length : endComment + 3;
            continue;
        }
        if (xml.startsWith("<![CDATA[", ltIndex)) {
            const endCdata = xml.indexOf("]]>", ltIndex + 9);
            const cdataBody = endCdata === -1
                ? xml.slice(ltIndex + 9)
                : xml.slice(ltIndex + 9, endCdata);
            if (stack.length > 0) {
                stack[stack.length - 1].textChunks.push(cdataBody);
            }
            cursor = endCdata === -1 ? xml.length : endCdata + 3;
            continue;
        }
        if (xml.startsWith("<?", ltIndex)) {
            const endPi = xml.indexOf("?>", ltIndex + 2);
            const header = xml.slice(ltIndex, endPi === -1 ? ltIndex + 10 : endPi);
            if (/^<\?xml(\s|$)/i.test(header)) {
                hasXmlDeclaration = true;
            }
            cursor = endPi === -1 ? xml.length : endPi + 2;
            continue;
        }
        if (/^<!DOCTYPE\b/i.test(xml.slice(ltIndex, ltIndex + 12))) {
            hasDoctype = true;
            const endDoctype = findDoctypeEnd(xml, ltIndex + 9);
            const slice = xml.slice(ltIndex, endDoctype === -1 ? xml.length : endDoctype + 1);
            if (/<!ENTITY\b/i.test(slice)) {
                hasEntityDeclaration = true;
                extractEntityDeclarationsFromSlice(slice, entityDeclarations);
            }
            cursor = endDoctype === -1 ? xml.length : endDoctype + 1;
            continue;
        }
        if (xml.startsWith("<!", ltIndex)) {
            const endDecl = findTagEnd(xml, ltIndex + 2);
            const decl = xml.slice(ltIndex, endDecl === -1 ? xml.length : endDecl + 1);
            if (/<!ENTITY\b/i.test(decl)) {
                hasEntityDeclaration = true;
                extractEntityDeclarationsFromSlice(decl, entityDeclarations);
            }
            cursor = endDecl === -1 ? xml.length : endDecl + 1;
            continue;
        }
        const gtIndex = findTagEnd(xml, ltIndex + 1);
        if (gtIndex === -1) {
            break;
        }
        const rawTag = xml.slice(ltIndex + 1, gtIndex).trim();
        cursor = gtIndex + 1;
        if (!rawTag) {
            continue;
        }
        if (rawTag.startsWith("/")) {
            const closingName = rawTag.slice(1).trim().split(/\s+/)[0] || "";
            while (stack.length > 0) {
                const frame = stack.pop()!;
                const fullPath = [...stack.map((f) => f.name), frame.name].join(".");
                if (!frame.hasChildElement) {
                    const decoded = frame.textChunks.join("").trim();
                    if (decoded.length > 0) {
                        appendFieldValue(fields, frame.name, decoded);
                        appendFieldValue(paths, fullPath, decoded);
                    }
                }
                if (frame.name === closingName) {
                    break;
                }
            }
            continue;
        }
        const selfClosing = rawTag.endsWith("/");
        const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
        const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(tagBody);
        if (!nameMatch) {
            continue;
        }
        const tagName = nameMatch[1];
        elementCount += 1;
        seenNames.add(tagName);
        if (rootElement === null) {
            rootElement = tagName;
        }
        if (stack.length > 0) {
            stack[stack.length - 1].hasChildElement = true;
        }
        if (!selfClosing) {
            stack.push({
                name: tagName,
                hasChildElement: false,
                textChunks: [],
            });
        }
    }
    return {
        rootElement,
        elementCount,
        elementNames: Array.from(seenNames),
        hasXmlDeclaration,
        hasDoctype,
        hasEntityDeclaration,
        entityDeclarations,
        fields,
        paths,
    };
}
