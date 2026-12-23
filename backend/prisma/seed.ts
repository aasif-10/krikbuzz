import { prisma } from '../src/config/db';
import { ensureSeedData } from '../src/services/seedService';

ensureSeedData()
  .then(() => {
    console.log('Seed complete: admin user and demo match ensured.');
  })
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
