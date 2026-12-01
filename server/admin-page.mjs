import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const styles = `
    :root{font:16px/1.5 "Source Sans 3",system-ui,sans-serif;color:#173733;background:#f6f8f6}
    body{margin:0}main{max-width:64rem;margin:6vh auto;padding:1.5rem}header{display:flex;justify-content:space-between;align-items:center;gap:1rem}
    h1{font-size:clamp(1.6rem,4vw,2.4rem);line-height:1.1}a{color:#145344}section{overflow-x:auto;background:white;border:1px solid #d3ded7;border-radius:.5rem}
    table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:1rem;border-bottom:1px solid #e3e9e5}
    thead{background:#e8f0eb}tr:last-child td,tr:last-child th{border-bottom:0}.state{font-weight:bold}.up{color:#26603e}
    .down,.offline,.out_of_service{color:#9e371b}code{font:0.9rem monospace}footer{margin-top:1rem;font-size:.9rem}
`;

function ServiceRow({ instance }) {
  const { registration, statusInfo, responseTimeMs } = instance;
  return h('tr', null,
    h('th', { scope: 'row' }, registration.name),
    h('td', { className: 'state ' + statusInfo.status.toLowerCase() }, statusInfo.status),
    h('td', null, h('code', null, registration.serviceUrl)),
    h('td', null, responseTimeMs + ' ms'),
  );
}

function ServiceTable({ instances }) {
  const headings = ['Service', 'Status', 'Endpoint', 'Probe time'];
  return h('section', { 'aria-label': 'Service status' },
    h('table', null,
      h('thead', null, h('tr', null, headings.map(label => h('th', { key: label, scope: 'col' }, label)))),
      h('tbody', null, instances.map(instance => h(ServiceRow, { key: instance.id, instance }))),
    ),
  );
}

function AdminPage({ instances }) {
  return h('html', { lang: 'en' },
    h('head', null,
      h('meta', { charSet: 'utf-8' }),
      h('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
      h('meta', { httpEquiv: 'refresh', content: '30' }),
      h('title', null, 'Petclinic service health'),
      h('style', null, styles),
    ),
    h('body', null, h('main', null,
      h('header', null, h('h1', null, 'Petclinic service health'), h('a', { href: '/' }, 'Refresh now')),
      h(ServiceTable, { instances }),
      h('footer', null, 'Refreshes every 30 seconds · ', h('a', { href: '/instances' }, 'View JSON')),
    )),
  );
}

export function dashboard(instances) {
  return '<!doctype html>' + renderToStaticMarkup(h(AdminPage, { instances }));
}
