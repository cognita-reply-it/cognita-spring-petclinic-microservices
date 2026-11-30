'use client';

import { useEffect, useState } from 'react';
import { routeFor, type Route } from '../lib/clinic';
import { EditOwner, OwnerDetails, OwnerFields, OwnerList } from './Owners';
import { PetForm, Veterinarians, Visits } from './Care';
import Chat from './Chat';

function Welcome() {
  return <div className="welcome">
    <div className="welcome-body"><h1>Welcome to PetClinic</h1>
      <div className="actions">
        <a href="/owners" className="button">Find owners</a>
        <a href="/owners/new" className="button secondary">Register owner</a>
      </div>
    </div>
    <img src="/images/pets.png" alt="A cat and a dog" width="239" height="170" />
  </div>;
}

function Screen({ route }: { route: Route }) {
  switch (route.screen) {
    case 'welcome': return <Welcome />;
    case 'owners': return <OwnerList />;
    case 'newOwner': return <><h1>Register Owner</h1><OwnerFields /></>;
    case 'owner': return <OwnerDetails id={route.owner} />;
    case 'editOwner': return <EditOwner id={route.owner} />;
    case 'newPet': return <PetForm owner={route.owner} />;
    case 'editPet': return <PetForm owner={route.owner} pet={route.pet} />;
    case 'visits': return <Visits owner={route.owner} pet={route.pet} />;
    case 'vets': return <Veterinarians />;
  }
}

export default function Clinic({ initialPath }: { initialPath: string }) {
  const [hash, setHash] = useState('');
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const sync = () => { setHash(window.location.hash); setMenu(false); };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const route = routeFor(initialPath, hash);
  const current = ['owner', 'editOwner', 'newPet', 'editPet', 'visits'].includes(route.screen) ? 'owners' : route.screen;
  const links = [
    ['welcome', '/', 'Home'], ['owners', '/owners', 'Find owners'],
    ['newOwner', '/owners/new', 'Register owner'], ['vets', '/vets', 'Veterinarians'],
  ];
  return <>
    <a href="#main" className="skip" onClick={event => {
      event.preventDefault();
      document.getElementById('main')?.focus();
    }}>Skip to content</a>
    <header className="masthead"><div className="bar">
      <a className="brand" href="/" aria-label="PetClinic home" />
      <button className="menu-button" type="button" onClick={() => setMenu(!menu)} aria-controls="main-nav" aria-expanded={menu}>Menu</button>
      <nav aria-label="Main navigation" id="main-nav" className={menu ? 'expanded' : ''}>
        {links.map(([screen, href, label]) => <a href={href} aria-current={current === screen ? 'page' : undefined} key={href}>{label}</a>)}
      </nav>
    </div></header>
    <main id="main" className="content" tabIndex={-1}><Screen key={JSON.stringify(route)} route={route} /></main>
    <footer><img src="/images/spring-pivotal-logo.png" alt="Sponsored by Pivotal" width="200" height="42" /></footer>
    <Chat />
  </>;
}
