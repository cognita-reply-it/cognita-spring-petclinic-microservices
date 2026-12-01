import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { OwnerDetails, OwnerForm, Owners } from './owners.jsx';
import { PetForm, Visits, Veterinarians } from './care.jsx';
import Chat from './chat.jsx';

function Welcome() {
  return <><h1>Welcome to Petclinic</h1><img className="img-fluid" src="/images/pets.png" alt="pets logo" /></>;
}

const routes = [
  [/^\/welcome$/, Welcome],
  [/^\/owners$/, Owners],
  [/^\/owners\/new$/, OwnerForm],
  [/^\/owners\/details\/(?<ownerId>\d+)$/, OwnerDetails],
  [/^\/owners\/(?<ownerId>\d+)\/edit$/, OwnerForm],
  [/^\/owners\/(?<ownerId>\d+)\/new-pet$/, PetForm],
  [/^\/owners\/(?<ownerId>\d+)\/pets\/(?<petId>\d+)$/, PetForm],
  [/^\/owners\/(?<ownerId>\d+)\/pets\/(?<petId>\d+)\/visits$/, Visits],
  [/^\/vets$/, Veterinarians],
];

const links = [
  ['/welcome', 'Home', '⌂'], ['/owners', 'Find owners', '⌕'],
  ['/owners/new', 'Register owner', '+'], ['/vets', 'Veterinarians', '☷'],
];

function Navigation({ path }) {
  const [open, setOpen] = useState(false);
  return <nav className="navbar navbar-expand-lg navbar-dark" aria-label="Main navigation">
    <div className="container-fluid">
      <a className="navbar-brand" href="#!/welcome" aria-label="PetClinic home"><span /></a>
      <button className="navbar-toggler" type="button" aria-label="Toggle navigation" aria-expanded={open}
        aria-controls="main-navbar" onClick={() => setOpen(!open)}><span className="navbar-toggler-icon" /></button>
      <div id="main-navbar" className={'collapse navbar-collapse' + (open ? ' show' : '')}>
        <ul className="navbar-nav me-auto mb-2 mb-lg-0">{links.map(([href, label, icon]) =>
          <li key={href} className="nav-item">
            <a className={'nav-link' + (href === path ? ' active' : '')} href={'#!' + href}
              aria-current={href === path ? 'page' : undefined} onClick={() => setOpen(false)}>
              <span className="menu-icon" aria-hidden="true">{icon}</span>{label}
            </a>
          </li>)}</ul>
      </div>
    </div>
  </nav>;
}

function resolveRoute() {
  const path = location.hash.replace(/^#!/, '').split('?')[0];
  for (const [pattern, Page] of routes) {
    const match = pattern.exec(path);
    if (match) return { Page, path, parameters: match.groups };
  }
  history.replaceState(null, '', '#!/welcome');
  return { Page: Welcome, path: '/welcome' };
}

function App() {
  const [{ Page, path, parameters }, setRoute] = useState(resolveRoute);
  const main = useRef(null);

  function followLink(event) {
    const link = event.target.closest('a[href^="#!/"]');
    if (!link || link.target || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== link.hash) {
      history.pushState(null, '', link.hash);
      // Commit the destination before transferring keyboard focus to its content.
      flushSync(() => setRoute(resolveRoute()));
    }
    main.current.focus();
  }
  useEffect(() => {
    const navigate = () => setRoute(resolveRoute());
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  return <div onClick={followLink}>
    <Navigation key={path} path={path} />
    <div className="container-fluid"><main ref={main} tabIndex={-1} className="container xd-container"><Page key={path} {...parameters} /></main></div>
    <Chat />
    <footer className="container text-center"><img src="/images/spring-pivotal-logo.png" alt="Sponsored by Pivotal" /></footer>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
