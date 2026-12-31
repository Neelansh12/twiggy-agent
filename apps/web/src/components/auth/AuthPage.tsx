import { useState, type FormEvent } from 'react';
import {
  ChefHat,
  Clock3,
  IndianRupee,
  Leaf,
  LockKeyhole,
  Mail,
  MapPin,
  ShieldCheck,
  Sparkles,
  Utensils,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export function AuthPage() {
  const { login, signup } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<'veg' | 'jain' | 'eggetarian' | 'nonveg'>('veg');
  const [allergens, setAllergens] = useState('');
  const [budget, setBudget] = useState(500);
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'login') await login(email, password);
      else {
        await signup({
          email,
          password,
          city,
          diet,
          allergens: allergens
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
          defaultBudget: budget,
          address: address || null,
        });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to continue');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-shell">
      <section className="auth-brand" aria-label="Twiggy Genie introduction">
        <div className="auth-brand-head">
          <div className="brand-mark"><ChefHat size={25} /></div>
          <span className="auth-wordmark">twiggy<span>.</span></span>
          <span className="auth-brand-tag">Your food, your way</span>
        </div>
        <div className="auth-hero-copy">
          <span className="auth-eyebrow"><Sparkles size={15} /> YOUR PERSONAL FOOD COMPANION</span>
          <h1>Good food.<br /><span>No guesswork.</span></h1>
          <p>Find something delicious, made for your tastes, your budget and your day.</p>
          <div className="auth-benefits">
            <div><Leaf size={17} /><span>Choose what works for you</span></div>
            <div><IndianRupee size={17} /><span>Keep every order on budget</span></div>
            <div><ShieldCheck size={17} /><span>Review before you confirm</span></div>
          </div>
        </div>
        <div className="auth-food-visual" aria-hidden="true">
          <div className="food-orbit food-orbit-one" />
          <div className="food-orbit food-orbit-two" />
          <div className="food-plate"><Utensils size={48} strokeWidth={1.25} /></div>
          <div className="food-note food-note-top"><span className="food-note-icon"><MapPin size={15} /></span><span><strong>Made for your city</strong><small>Local favourites, one chat away</small></span></div>
          <div className="food-note food-note-bottom"><span className="food-note-icon warm"><Clock3 size={15} /></span><span><strong>Your next meal, sorted</strong><small>Tell Genie what sounds good</small></span></div>
          <span className="food-spark food-spark-one">✦</span>
          <span className="food-spark food-spark-two">✳</span>
        </div>
      </section>
      <section className="auth-card">
        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Log in</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'active' : ''} onClick={() => setMode('signup')}>Create account</button>
        </div>
        <div className="auth-card-heading">
          <span className="auth-card-kicker">{mode === 'login' ? 'WELCOME BACK' : 'LET’S GET YOU STARTED'}</span>
          <h2>{mode === 'login' ? 'Your next favourite is waiting.' : 'A little more about you.'}</h2>
          <p>{mode === 'login' ? 'Log in to pick up where your cravings left off.' : 'Genie uses these preferences to find a better fit.'}</p>
        </div>
        <form onSubmit={submit}>
          <label>
            Email
            <span className="input-wrap"><Mail size={17} /><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" /></span>
          </label>
          <label>
            Password
            <span className="input-wrap"><LockKeyhole size={17} /><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={mode === 'signup' ? 8 : 1} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></span>
          </label>
          {mode === 'signup' && (
            <div className="auth-grid">
              <label>City<select value={city} onChange={(event) => setCity(event.target.value)}>
                {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].map((item) => <option key={item}>{item}</option>)}
              </select></label>
              <label>Diet<select value={diet} onChange={(event) => setDiet(event.target.value as typeof diet)}>
                <option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option>
              </select></label>
              <label>Allergens<input value={allergens} onChange={(event) => setAllergens(event.target.value)} placeholder="peanut, dairy" /></label>
              <label>Default budget (₹)<input type="number" min="1" max="100000" value={budget} onChange={(event) => setBudget(Number(event.target.value))} /></label>
              <label className="auth-wide">Delivery address<input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Optional" /></label>
            </div>
          )}
          {error && <div className="inline-error" role="alert">{error}</div>}
          <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}<span aria-hidden="true">→</span></button>
        </form>
        <p className="auth-secure-note"><ShieldCheck size={14} /> Your account details stay private and secure.</p>
      </section>
    </main>
  );
}
