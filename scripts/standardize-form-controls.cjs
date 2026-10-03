// One-time source migration; shared components preserve form submission.
const ts = require('typescript');
const fs = require('fs');
const path = require('path');

const attr = (n, name) => n.attributes.properties.find(a => a.name?.getText() === name);
function expression(a) {
  if (!a?.initializer) return 'true';
  return ts.isStringLiteral(a.initializer) ? JSON.stringify(a.initializer.text) : a.initializer.expression.getText();
}
function textLabel(n) {
  const parts = n.children.filter(c => !ts.isJsxText(c) || c.text.trim()).map(c => {
    if (ts.isJsxExpression(c)) return `String(${c.expression.getText()})`;
    if (ts.isJsxText(c)) return JSON.stringify(c.text.replace(/\s+/g, ' ').trim().replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"'));
    throw new Error('Unsupported option label');
  });
  return parts.length === 1 ? parts[0] : `[${parts.join(', ')}].join(' ')`;
}
function optionObject(n) {
  const v = attr(n.openingElement, 'value');
  return `({ value: String(${v ? expression(v) : textLabel(n)}), label: ${textLabel(n)} })`;
}
function childrenOptions(n, source) {
  const parts = [];
  let placeholder;
  for (const child of n.children) {
    if (ts.isJsxText(child)) continue;
    if (ts.isJsxElement(child)) {
      if (attr(child.openingElement, 'disabled')) { placeholder = textLabel(child); continue; }
      parts.push(optionObject(child));
    } else if (ts.isJsxExpression(child) && child.expression) {
      const expr = child.expression;
      const replacements = [];
      function visit(node) {
        if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'option') {
          if (attr(node.openingElement, 'disabled')) throw new Error('Disabled dynamic option requires review');
          replacements.push([node.getStart() - expr.getStart(), node.end - expr.getStart(), optionObject(node)]);
          return;
        }
        ts.forEachChild(node, visit);
      }
      visit(expr);
      let str = expr.getText(source);
      for (const [start, end, replacement] of replacements.sort((a,b) => b[0]-a[0])) str = str.slice(0,start)+replacement+str.slice(end);
      parts.push(`...(${str})`);
    }
  }
  return { options: `[${parts.join(', ')}]`, placeholder };
}
function changeHandler(a) {
  const arrow = a.initializer.expression;
  if (!ts.isArrowFunction(arrow) || arrow.parameters.length !== 1) throw new Error('Review change handler');
  const name = arrow.parameters[0].name.getText();
  let str = arrow.getText();
  str = str.replace(new RegExp(`\\b${name}\\.(?:target|currentTarget)\\.value`, 'g'), name);
  return `onChange={${str}}`;
}
const changed = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(file); continue; }
    if (!file.endsWith('.tsx')) continue;
    const source = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const edits = [], imports = new Set();
    function visit(n) {
      const select = ts.isJsxElement(n) && n.openingElement.tagName.getText(sf) === 'select';
      const input = ts.isJsxSelfClosingElement(n) && n.tagName.getText(sf) === 'input' && ['date','time'].includes(attr(n,'type')?.initializer?.text);
      if (select || input) {
        const opening = select ? n.openingElement : n;
        const component = select ? 'Select' : attr(n,'type').initializer.text === 'date' ? 'DatePicker' : 'TimePicker';
        const attrs = [];
        let hasLabel = false;
        for (const a of opening.attributes.properties) {
          const key = a.name?.getText();
          if (key === 'type') continue;
          if (key === 'onBlur' || key === 'onKeyDown') throw new Error(`${file}: time auto-save requires manual migration`);
          if (key === 'onChange') { attrs.push(changeHandler(a)); continue; }
          if (key === 'aria-label') { hasLabel = true; attrs.push(select ? a.getText() : a.getText().replace('aria-label','ariaLabel')); continue; }
          if (select && ['value','defaultValue'].includes(key)) { attrs.push(`${key}={String(${expression(a)})}`); continue; }
          if (key === 'className') {
            // Border/padding/text belong to the shared control, not its wrapper.
            // Layout-specific adjustments are reviewed after conversion.
            continue;
          }
          attrs.push(a.getText());
        }
        if (!hasLabel) {
          const name = attr(opening,'name');
          const label = name ? expression(name) : JSON.stringify('Choose '+(select ? 'option' : component === 'DatePicker' ? 'date' : 'time'));
          attrs.push(`${select ? 'aria-label' : 'ariaLabel'}={${label}}`);
        }
        if (select) {
          const result = childrenOptions(n,sf);
          attrs.push(`options={${result.options}}`);
          if (result.placeholder) attrs.push(`placeholder={${result.placeholder}}`);
        } else if (component === 'DatePicker') attrs.push('size="field"');
        edits.push([n.getStart(sf),n.end,`<${component} ${attrs.join('\n')} />`]);
        imports.add(component);
        return;
      }
      ts.forEachChild(n,visit);
    }
    // AutomationControls has a blur-to-save time input; update it manually.
    if (file.endsWith('AutomationControls.tsx')) continue;
    visit(sf);
    if (!edits.length) continue;
    let output = source;
    for (const [start,end,replacement] of edits.sort((a,b) => b[0]-a[0])) output = output.slice(0,start)+replacement+output.slice(end);
    let insertion = '';
    for (const name of imports) {
      const hasImport = sf.statements.some(s => ts.isImportDeclaration(s) && s.importClause?.namedBindings?.elements?.some(e => e.name.text === name));
      if (!hasImport) insertion += `import { ${name} } from "@/components/${name}";\n`;
    }
    if (output.startsWith('"use client";')) output = output.replace('"use client";', '"use client";\n'+insertion);
    else output = insertion+output;
    fs.writeFileSync(file,output);
    changed.push(`${file}: ${edits.length}`);
  }
}
walk('src');
console.log(changed.join('\n'));
