import { useState, type FormEvent } from 'react';
import { ChefHat, LockKeyhole, Mail } from 'lucide-react';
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
        <div className="brand-mark"><ChefHat size={26} /></div>
        <h1>Good food, guided by Genie.</h1>
        <p>Discover restaurants, build your cart and place a safe, confirmed order.</p>
      </section>
      <section className="auth-card">
        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Log in</button>
          <button type="button" className={mode === 'signup' ? 'active' : ''} onClick={() => setMode('signup')}>Create account</button>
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
          <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        </form>
      </section>
    </main>
  );
}
