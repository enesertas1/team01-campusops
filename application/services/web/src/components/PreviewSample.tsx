import type { PackMeta } from "../types";
export interface PreviewSampleProps {
    meta: PackMeta;
}
export function PreviewSample({ meta }: PreviewSampleProps) {
    const fixtures = meta.runtimeFixtures ?? [];
    const expectedPath = `web/src/${meta.domainSlug}/preview-sample.tsx`;
    const previewFixture = fixtures.find((item) => item.relativePath === expectedPath ||
        item.relativePath.endsWith("preview-sample.tsx") ||
        (item.fixtureId ?? "").toUpperCase().includes("PREVIEW"));
    if (!previewFixture || !previewFixture.content) {
        return null;
    }
    const rawHtmlSnippet = previewFixture.content.includes("<")
        ? previewFixture.content
        : `<b>${meta.domainTitle} Notice</b> — <img src="x" alt="badge" onerror="void(0)"> (${previewFixture.content})`;
    return (<section className="card preview-sample" data-fixture-id={previewFixture.fixtureId}>
      <div className="card-header">
        <h2 className="card-title">Legacy Note Markup Preview</h2>
        <span className="badge badge-neutral mono">{previewFixture.relativePath}</span>
      </div>
      <div className="card-body">
        <pre className="json-preview">
          <code>{rawHtmlSnippet}</code>
        </pre>
      </div>
    </section>);
}
export default PreviewSample;
