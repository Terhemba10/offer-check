export function About() {
  return (
    <div className="column">
      <h2>About</h2>
      <div className="panel">
        <p>Offer Check looks for warning signs in a recruiter message or offer letter and shows the evidence for each one.</p>
        <p>It cannot prove that an offer is real. Scammers can pass every automated check.</p>
        <p>A job not appearing on the careers pages checked is not proof of a scam; listings may be on other pages or require JavaScript.</p>
      </div>
      <div className="panel notice warn">
        <b>Before you accept anything</b>
        <p>Confirm the offer through contacts listed on the employer's official website, and never pay for a job offer.</p>
      </div>
      <div className="panel">
        <b>Your privacy</b>
        <p>Do not paste passport, ID or bank numbers. What you paste is stored so you can see it in History, which only this browser session can open. You can delete any check there.</p>
        <p>To run the checks, the server visits the websites involved and asks public domain registries (RDAP) about their domains.</p>
      </div>
    </div>
  );
}
