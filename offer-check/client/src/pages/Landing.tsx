import { Link } from 'react-router-dom';

export function Landing() {
  return (
    <div className="wrap">
      <header>
        <Link to="/" className="logo">Offer Check</Link>
        <nav>
          <Link to="/how-it-works">How it works</Link>
          <Link to="/history">History</Link>
          <Link to="/about">About</Link>
        </nav>
        <Link to="/check" className="btn primary">Check an offer</Link>
      </header>
      <section className="hero">
        <p className="tag">Free for job seekers</p>
        <h1>Check a job offer before you trust it.</h1>
        <p className="sub">Paste the message. See each check, its evidence and how long it took.</p>
        <div className="actions">
          <Link to="/check" className="btn primary">Check an offer</Link>
          <Link to="/how-it-works" className="btn">See how it works</Link>
        </div>
      </section>
      <div className="strip">
        <span>Sender domain</span><span>Domain age</span><span>Careers page</span><span>Red flags</span>
      </div>
      <section className="cards">
        <div className="card"><i /><b>Clear evidence</b><p>Every warning shows what was found.</p></div>
        <div className="card"><i /><b>Recovers from failure</b><p>Retry one failed check. Finished work stays saved.</p></div>
        <div className="card"><i /><b>Honest results</b><p>Unfinished checks say "Couldn't verify".</p></div>
      </section>
    </div>
  );
}
