import { App, MarkdownRenderChild, MarkdownRenderer, MarkdownPostProcessorContext, loadMermaid } from 'obsidian';
import { THEME_DARK, THEME_LIGHT } from './themes';


async function renderMarkdown(str: string, el: HTMLElement, ctx: MarkdownPostProcessorContext, app: App) {
    const markdownRenderChild = new MarkdownRenderChild(el);
    const markdownEl = el.createDiv();
    markdownEl.addClass("mehrmaid-markdown-container");
    if (ctx && !(typeof ctx == "string")) {
        ctx.addChild(markdownRenderChild);
    }
    await MarkdownRenderer.render(app, str, markdownEl, ctx.sourcePath, markdownRenderChild);
    return markdownEl;
}


function convertMathSyntax(source: string) {
    return source.replace(/"((?:\\.|[^"\\])*)"/g, (_match, label: string) => {
        const converted = label.replace(/(^|[^$])\$([^$\r\n]+)\$(?!\$)/g, (_mathMatch, prefix: string, math: string) =>
            `${prefix}$$${math}$$`);
        return `"${converted}"`;
    });
}


function createPeleLayoutPlaceholder(token: string, width: number, height: number) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    const font = "16px 'Trebuchet MS', Verdana, Arial, sans-serif";
    if (context) {
        context.font = font;
    }
    const markerWidth = context?.measureText(token).width ?? token.length * 9;
    const characterWidth = context?.measureText("M").width ?? 12;
    const columnCount = Math.ceil(Math.max(0, (Math.max(width, 10) - markerWidth) / characterWidth));
    const rowCount = Math.max(1, Math.ceil(Math.max(height, 10) / 20));
    const firstLine = token + "M".repeat(columnCount);
    const remainingLines = Array.from({ length: rowCount - 1 }, () => "M".repeat(columnCount + Math.ceil(markerWidth / characterWidth)));
    return [firstLine, ...remainingLines].join("\n");
}


function replacePeleLabel(svg: SVGSVGElement, token: string, markdownEl: HTMLElement, width: number, height: number) {
    const label = Array.from(svg.querySelectorAll("foreignObject, text"))
        .find((element) => element.textContent?.includes(token));
    if (!label) {
        return false;
    }

    const foreignObjectLabel = label.localName === "foreignObject";
    const labelGroup = foreignObjectLabel ? label : label.closest("g.label");
    const target = labelGroup ?? label;
    let bounds: DOMRect | SVGRect;
    try {
        bounds = (target as SVGGraphicsElement).getBBox();
    } catch (_error) {
        return false;
    }

    const foreignObject = document.createElementNS("http://www.w3.org/2000/svg", "foreignObject");
    foreignObject.setAttribute("x", String(bounds.x + (bounds.width - width) / 2));
    foreignObject.setAttribute("y", String(bounds.y + (bounds.height - height) / 2));
    foreignObject.setAttribute("width", String(width));
    foreignObject.setAttribute("height", String(height));
    foreignObject.setAttribute("overflow", "visible");

    markdownEl.style.display = "inline-block";
    markdownEl.style.width = `${width}px`;
    markdownEl.style.height = `${height}px`;
    markdownEl.style.maxWidth = "none";
    markdownEl.style.overflow = "visible";

    if (foreignObjectLabel) {
        label.replaceChildren(markdownEl);
        label.setAttribute("x", foreignObject.getAttribute("x") ?? "0");
        label.setAttribute("y", foreignObject.getAttribute("y") ?? "0");
        label.setAttribute("width", String(width));
        label.setAttribute("height", String(height));
        label.setAttribute("overflow", "visible");
    } else if (labelGroup) {
        labelGroup.replaceChildren(foreignObject);
        foreignObject.appendChild(markdownEl);
    } else {
        target.replaceWith(foreignObject);
        foreignObject.appendChild(markdownEl);
    }

    return true;
}


export async function renderMehrmaid(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext, app: App) {
    const mermaid = await loadMermaid();

    let config = {};
    if (document.body.classList.contains("theme-dark")) {
        config = THEME_DARK;
        source += "\n" + "classDef primary fill:#8a5cf5";
    } else {
        config = THEME_LIGHT;
        source += "\n" + "classDef primary fill:#a68afa";
    }

    mermaid.initialize(config);
    mermaid.mermaidAPI.setConfig(config);

    const originalSource = source;
    const graphId = "mehrmaid" + "-" + ctx.getSectionInfo(el)?.lineStart + "-" + Date.now();
    const renderDirectly = async () => {
        const { svg } = await mermaid.render(graphId + "-direct", convertMathSyntax(originalSource));
        el.empty();
        el.addClass("mermaid");
        el.insertAdjacentHTML("beforeend", svg);
    };
    const renderPeleMarkdown = async (matches: RegExpMatchArray, markdownEls: HTMLElement[], widths: number[], heights: number[]) => {
        const tokens = matches.map((_match, i) => `MP${i}X`);
        let peleSource = originalSource;
        for (let i = 0; i < matches.length; i++) {
            const placeholder = createPeleLayoutPlaceholder(tokens[i], widths[i], heights[i]);
            peleSource = peleSource.replace(matches[i], `"${placeholder}"`);
        }

        const { svg } = await mermaid.render(graphId + "-pele", peleSource);
        el.empty();
        el.addClass("mermaid");
        el.insertAdjacentHTML("beforeend", svg);
        const svgElement = el.querySelector("svg");
        if (!svgElement) {
            await renderDirectly();
            return;
        }

        for (let i = 0; i < tokens.length; i++) {
            if (!replacePeleLabel(svgElement, tokens[i], markdownEls[i], widths[i], heights[i])) {
                await renderDirectly();
                return;
            }
        }
    };

    const matches = source.match(/"([^\"]*?)"/g);
    if (!matches) {
        await renderDirectly();
        return;
    }

    const promises = [];
    for (let match of matches) {
        match = match.substring(1, match.length - 1);
        promises.push(renderMarkdown(match, el, ctx, app));
    }
    const markdownEls = await Promise.all(promises);

    const widths: number[] = [];
    const heights: number[] = [];
    for (const markdownEl of markdownEls) {
        const content = Array.from(markdownEl.querySelectorAll<HTMLElement>(".table-wrapper, table, img"));
        widths.push(Math.ceil(Math.max(
            markdownEl.offsetWidth,
            markdownEl.scrollWidth,
            ...content.map((element) => Math.max(element.offsetWidth, element.scrollWidth))
        )));
        heights.push(Math.ceil(Math.max(
            markdownEl.offsetHeight,
            markdownEl.scrollHeight,
            ...content.map((element) => Math.max(element.offsetHeight, element.scrollHeight))
        )));
    }

    el.empty();

    for (let i = 0; i < matches.length; i++) {
        const match = matches[i];
        const width = Math.max(widths[i], 10);
        const height = Math.max(heights[i], 10);
        const id = match.replace(/[^a-zA-Z0-9]/g, "") + i;
        source = source.replace(match,
            `<div class="${id} cm-sizer" style="width: ${width}px; height: ${height - 7}px; display: inline-block;"></div>`);
    }

    const { svg } = await mermaid.render(graphId, source);
    el.insertAdjacentHTML('beforeend', svg);

    // Pele strips HTML labels, so the sizing placeholders are absent from its SVG.
    const placeholdersMissing = matches.some((match, i) => {
        const id = match.substring(1, match.length - 1).replace(/[^a-zA-Z0-9]/g, "") + i;
        return !el.getElementsByClassName(id)[0];
    });
    if (svg.includes("pele-flowchart") || placeholdersMissing) {
        await renderPeleMarkdown(matches, markdownEls, widths, heights);
        return;
    }

    for (let i = 0; i < markdownEls.length; i++) {
        const id = matches[i].replace(/[^a-zA-Z0-9]/g, "") + i;
        const htmlEl = el.getElementsByClassName(id)[0];
        if (htmlEl) {
            htmlEl.appendChild(markdownEls[i]);
        }
    }
};
