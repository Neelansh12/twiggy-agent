import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export function ProfileModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, updateProfile } = useAuth();
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState('');
  const [budget, setBudget] = useState(500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !user?.profile) return;
    setCity(user.profile.city);
    setAddress(user.profile.address ?? '');
    setDiet(user.profile.diet);
    setAllergens(user.profile.allergens.join(', '));
    setBudget(user.profile.defaultBudget);
  }, [open, user]);

  if (!open) return null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await updateProfile({
        city: city as 'Bengaluru' | 'Mumbai' | 'Delhi' | 'Hyderabad' | 'Chennai' | 'Pune',
        address: address || null,
        diet: diet as 'veg' | 'jain' | 'eggetarian' | 'nonveg',
        allergens: allergens.split(',').map((item) => item.trim()).filter(Boolean),
        defaultBudget: budget,
      });
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save profile');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-title">
        <header><div><span className="panel-kicker">Preferences</span><h2 id="profile-title">Profile settings</h2></div><button type="button" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
        <form onSubmit={submit}>
          <label>City<select value={city} onChange={(event) => setCity(event.target.value)}>
            {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].map((item) => <option key={item}>{item}</option>)}
          </select></label>
          <label>Delivery address<input value={address} onChange={(event) => setAddress(event.target.value)} /></label>
          <label>Diet<select value={diet} onChange={(event) => setDiet(event.target.value)}>
            <option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option>
          </select></label>
          <label>Allergens<input value={allergens} onChange={(event) => setAllergens(event.target.value)} /></label>
          <label>Default budget (₹)<input type="number" min="1" max="100000" value={budget} onChange={(event) => setBudget(Number(event.target.value))} /></label>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save preferences'}</button>
        </form>
      </section>
    </div>
  );
}
