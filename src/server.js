import {app} from './app.js';
import {demoEnabled} from './onboarding.js';
const port=Number(process.env.PORT || 3000);
app.listen(port, demoEnabled() ? '127.0.0.1' : undefined, ()=>console.log(`Luvora at http://localhost:${port}`));
