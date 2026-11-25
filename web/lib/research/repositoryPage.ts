import { DomUtils, parseDocument } from "htmlparser2";

const HOSTS = new Set(["www.ecoi.net", "www.refworld.org", "reliefweb.int"]);
const hasClass = (classes: string | undefined, name: string) => classes?.split(/\s+/).includes(name) ?? false;

export function ecoiOriginalLink(html: string, recordUrl: string): string | undefined {
  const id = new URL(recordUrl).pathname.match(/\/(\d+)\.html$/)?.[1];
  if (!id) return undefined;
  const doc = parseDocument(html);
  const content = DomUtils.findOne(tag => hasClass(tag.attribs.class, "document-content"), doc.children);
  const sidebar = content && DomUtils.nextElementSibling(content);
  const metadata = sidebar && DomUtils.findOne(tag => hasClass(tag.attribs.class, "document-metadata") &&
    tag.attribs["data-ecoi-id"] === id, [sidebar]);
  if (!metadata) return undefined;
  const label = DomUtils.findOne(tag => tag.name === "dt" &&
    /^(?:original link|originallink):?$/i.test(DomUtils.textContent(tag).trim()), metadata.children);
  const field = label && DomUtils.nextElementSibling(label);
  if (field?.name !== "dd") return undefined;
  const links = DomUtils.findAll(tag => tag.name === "a" && !!tag.attribs.href, field.children);
  return links.length === 1 ? links[0].attribs.href : undefined;
}

export function repositoryPage(url: string, html: string): { attachment?: string; body?: string } | undefined {
  if (!URL.canParse(url)) return undefined;
  const base = new URL(url);
  if (!HOSTS.has(base.hostname)) return undefined;

  const ecoiId = base.hostname === "www.ecoi.net"
    ? base.pathname.match(/^\/(?:en\/document|de\/dokument)\/(\d+)\.html$/)?.[1]
    : undefined;
  const relief = base.hostname === "reliefweb.int" && base.pathname.startsWith("/report/");
  const refworld = base.hostname === "www.refworld.org" && /^\/(?:reference|policy|jurisprudence|legal)\//.test(base.pathname);
  if (!ecoiId && !relief && !refworld) return undefined;

  const doc = parseDocument(html);
  const bodyClass = ecoiId ? "document-content" : "rw-report__content";
  const body = DomUtils.findOne(tag => hasClass(tag.attribs.class, bodyClass), doc.children);
  if (ecoiId && body) {
    // Associated-document titles and abstracts belong to the catalogue, not this document.
    for (const child of body.children.slice()) {
      if (!DomUtils.isTag(child) || !hasClass(child.attribs.class, "doc-list")) continue;
      const heading = DomUtils.prevElementSibling(child);
      if (heading?.name === "h3") DomUtils.removeElement(heading);
      DomUtils.removeElement(child);
    }
  }
  const attachmentSection = relief
    ? DomUtils.findOne(tag => hasClass(tag.attribs.class, "rw-attachment--report"), doc.children)
    : null;
  const root = ecoiId ? body : attachmentSection ?? doc;
  const attachment = root && DomUtils.findAll(tag => tag.name === "a" && !!tag.attribs.href, root.children)
    .map(tag => tag.attribs.href)
    .filter(href => URL.canParse(href, base))
    .map(href => new URL(href, base))
    .find(candidate => {
      if (candidate.origin !== base.origin || candidate.username || candidate.password || !/\.pdf$/i.test(candidate.pathname)) return false;
      if (/%(?:25|2e|2f|5c)/i.test(candidate.pathname)) return false;
      if (ecoiId) return new RegExp(`^/(?:en|de)/file/local/${ecoiId}/`).test(candidate.pathname);
      if (relief) return !!attachmentSection && /^\/attachments\/[\da-f-]{36}\//i.test(candidate.pathname);
      return /^\/sites\/default\/files\/(?:legacy-pdf|attachments|\d{4}-\d{2})\//.test(candidate.pathname);
    });

  if (attachmentSection) DomUtils.removeElement(attachmentSection);
  const content = body && DomUtils.findAll(tag => tag.name === "p" || tag.name === "blockquote" || tag.name === "table", body.children);
  const inline = content?.some(tag => DomUtils.textContent(tag).trim().length >= 60);
  const inlineBody = inline && body ? DomUtils.getInnerHTML(body) : "";
  if (attachment) return { attachment: attachment.origin + attachment.pathname, body: inlineBody };
  if (ecoiId && body) return { body: inlineBody };
  return body ? { body: DomUtils.getInnerHTML(body) } : undefined;
}
