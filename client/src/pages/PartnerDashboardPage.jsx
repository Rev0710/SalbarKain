import NgoDashboard from './NgoDashboard.jsx';
import MerchantDashboard from './MerchantDashboard.jsx';

// Partner workspace: stores get the merchant dashboard, NGOs and shelters the NGO
// one. Admins use the admin dashboard at /admin (App redirects them there).
export default function PartnerDashboardPage(props) {
  return props.session.role === 'merchant' ? <MerchantDashboard {...props} /> : <NgoDashboard {...props} />;
}
