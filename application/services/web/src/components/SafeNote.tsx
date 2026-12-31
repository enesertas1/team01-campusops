import DOMPurify from "dompurify";
// Note and record text is free text any user can submit, so it is never rendered as raw HTML.
// Plain-text notes are shown as characters only (React escapes them). Rich-text notes keep a
// small allowlist of inline formatting tags; scripts, event handlers and URLs are dropped.
const ALLOWED_TAGS = ["b", "strong", "i", "em", "u", "br", "p", "ul", "ol", "li", "span"];
export function SafeNote({ text, className, contentFormat, rich }: {
    text: string;
    className?: string;
    contentFormat?: string;
    rich?: boolean;
}) {
    const asHtml = rich || (contentFormat ?? "").toLowerCase().includes("html");
    const format = contentFormat || (rich ? "rich" : "plain");
    if (asHtml) {
        const clean = DOMPurify.sanitize(text ?? "", {
            ALLOWED_TAGS,
            ALLOWED_ATTR: [],
            FORBID_TAGS: ["style"],
        });
        return (<div className={className} data-content-format={format}
            dangerouslySetInnerHTML={{ __html: clean }}/>);
    }
    return (<div className={className} data-content-format={format}>{text}</div>);
}
export default SafeNote;
