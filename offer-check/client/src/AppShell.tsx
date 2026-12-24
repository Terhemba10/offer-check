import { Link, NavLink, Outlet } from 'react-router-dom';

const items = [
  ['/check', 'New check'],
  ['/history', 'History'],
  ['/how-it-works', 'How it works'],
  ['/about', 'About'],
] as const;

export function AppShell() {
  return (
    <div className="app">
      <aside>
        <Link to="/" className="logo">Offer Check</Link>
        {items.map(([to, label]) => (
          <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'item on' : 'item')}>
            {label}
          </NavLink>
        ))}
      </aside>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
