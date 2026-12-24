import { Route, Routes } from 'react-router-dom';
import { AppShell } from './AppShell.tsx';
import { About } from './pages/About.tsx';
import { History } from './pages/History.tsx';
import { HowItWorks } from './pages/HowItWorks.tsx';
import { Landing } from './pages/Landing.tsx';
import { NewCheck } from './pages/NewCheck.tsx';

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route element={<AppShell />}>
        <Route path="/check" element={<NewCheck />} />
        <Route path="/history" element={<History />} />
        <Route path="/how-it-works" element={<HowItWorks />} />
        <Route path="/how-it-works/:id" element={<HowItWorks />} />
        <Route path="/about" element={<About />} />
        <Route path="*" element={<p>Page not found.</p>} />
      </Route>
    </Routes>
  );
}
