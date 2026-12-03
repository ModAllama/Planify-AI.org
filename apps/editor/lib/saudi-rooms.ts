import { registerMessages } from '@pascal-app/core'
import { registerArabicCatalog } from './ar-catalog'

/**
 * Arabic names for the room-name catalog, including the Saudi rooms (majlis,
 * diwaniya, maid's room...). Registered on top of the bundled Arabic pack, so
 * these win for the same IDs. To stop using them, remove the call in
 * `app/client-bootstrap.tsx`.
 */
const ROOM_NAMES_AR: Record<string, string> = {
  'editor.roomName.livingRoom': 'غرفة المعيشة',
  'editor.roomName.familyRoom': 'صالة العائلة',
  'editor.roomName.diningRoom': 'غرفة الطعام',
  'editor.roomName.kitchen': 'المطبخ',
  'editor.roomName.kitchenette': 'مطبخ صغير',
  'editor.roomName.pantry': 'المخزن الغذائي',
  'editor.roomName.lounge': 'الصالة',
  'editor.roomName.den': 'غرفة جلوس',
  'editor.roomName.library': 'المكتبة',
  'editor.roomName.playroom': 'غرفة الألعاب',
  'editor.roomName.homeCinema': 'سينما منزلية',
  'editor.roomName.gamesRoom': 'غرفة الألعاب',
  'editor.roomName.sunroom': 'غرفة شمسية',
  'editor.roomName.bedroom': 'غرفة نوم',
  'editor.roomName.primaryBedroom': 'غرفة النوم الرئيسية',
  'editor.roomName.guestRoom': 'غرفة الضيوف',
  'editor.roomName.kidsRoom': 'غرفة الأطفال',
  'editor.roomName.nursery': 'غرفة الرضيع',
  'editor.roomName.dressingRoom': 'غرفة الملابس',
  'editor.roomName.walkInCloset': 'خزانة ملابس',
  'editor.roomName.bathroom': 'حمام',
  'editor.roomName.enSuite': 'حمام داخلي',
  'editor.roomName.showerRoom': 'غرفة الاستحمام',
  'editor.roomName.toilet': 'دورة مياه',
  'editor.roomName.powderRoom': 'حمام الضيوف',
  'editor.roomName.office': 'مكتب',
  'editor.roomName.study': 'غرفة مذاكرة',
  'editor.roomName.studio': 'استديو',
  'editor.roomName.workshop': 'ورشة',
  'editor.roomName.gym': 'نادي رياضي',
  'editor.roomName.entrance': 'المدخل',
  'editor.roomName.hallway': 'الصالة الداخلية',
  'editor.roomName.corridor': 'الممر',
  'editor.roomName.landing': 'بسطة السلم',
  'editor.roomName.stairwell': 'بيت الدرج',
  'editor.roomName.mudroom': 'غرفة الأحذية',
  'editor.roomName.laundry': 'غرفة الغسيل',
  'editor.roomName.utilityRoom': 'غرفة الخدمات',
  'editor.roomName.storage': 'مخزن',
  'editor.roomName.closet': 'خزانة',
  'editor.roomName.boilerRoom': 'غرفة السخانات',
  'editor.roomName.cellar': 'قبو',
  'editor.roomName.basement': 'بدروم',
  'editor.roomName.attic': 'علية',
  'editor.roomName.garage': 'مرآب',
  'editor.roomName.garden': 'حديقة',
  'editor.roomName.patio': 'فناء',
  'editor.roomName.terrace': 'تراس',
  'editor.roomName.balcony': 'شرفة',
  'editor.roomName.porch': 'رواق',
  'editor.roomName.veranda': 'برندة',
  'editor.roomName.deck': 'سطح خشبي',
  'editor.roomName.courtyard': 'حوش',
  'editor.roomName.poolArea': 'منطقة المسبح',
  'editor.roomName.carport': 'مظلة سيارات',
  'editor.roomName.gardenShed': 'مخزن الحديقة',
  'editor.roomName.majlis': 'مجلس',
  'editor.roomName.womensMajlis': 'مجلس النساء',
  'editor.roomName.diwaniya': 'ديوانية',
  'editor.roomName.prayerRoom': 'مصلى',
  'editor.roomName.prepKitchen': 'مطبخ تحضير',
  'editor.roomName.maidsRoom': 'غرفة الخادمة',
  'editor.roomName.driversRoom': 'غرفة السائق',
  'editor.roomName.guestEntrance': 'مدخل الضيوف',
  'editor.roomName.outdoorMajlis': 'مجلس خارجي',
  'editor.roomName.mezzanine': 'ميزانين',
  'editor.roomName.loft': 'دور علوي',
  'editor.roomName.readingNook': 'ركن القراءة',
  'editor.roomName.gallery': 'معرض',
  'editor.roomName.section.living': 'المعيشة',
  'editor.roomName.section.sleeping': 'النوم',
  'editor.roomName.section.bathrooms': 'الحمامات',
  'editor.roomName.section.work': 'العمل والهوايات',
  'editor.roomName.section.circulation': 'الحركة',
  'editor.roomName.section.utility': 'الخدمات والتخزين',
  'editor.roomName.section.outdoor': 'الخارج',
  'editor.roomName.section.mezzanine': 'ميزانين',
}

let registered = false

export function registerSaudiRoomNames(): void {
  if (registered) return
  registered = true
  void registerMessages('ar', '', ROOM_NAMES_AR)
  registerArabicCatalog()
}
