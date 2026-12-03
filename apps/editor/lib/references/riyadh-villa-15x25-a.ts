// Reference plan (agent-dev-66). Data only. Traced by hand, approximate.
export const REF = {
 "schema": "planify-reference/1",
 "id": "riyadh-villa-15x25-a",
 "title_ar": "فيلا سكنية 15 × 25 م",
 "source": {
  "file": "user-supplied permit drawing",
  "permission": "the user stated in chat on 2026-12-02 that he has permission to use it; not verified by us"
 },
 "units": "m",
 "axes": "x east from the west plot edge; y north from the street edge; street on the south",
 "plot": {
  "width": 15,
  "depth": 25,
  "street_side": "S",
  "street_width": 15,
  "neighbors": [
   "N",
   "E",
   "W"
  ]
 },
 "floors": [
  {
   "id": "G",
   "name_ar": "الدور الأرضي",
   "rooms": [
    {
     "id": "bed_nw",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      0.15,
      19.3,
      4.2,
      24.8
     ],
     "area": 22.3,
     "labeled_dims": [
      4.0,
      5.5
     ],
     "confidence": "read"
    },
    {
     "id": "shaft",
     "kind": "shaft",
     "name_ar": "فتحة تهوية",
     "rect": [
      4.45,
      23.0,
      6.55,
      24.8
     ],
     "area": 3.8,
     "labeled_dims": [
      2.2,
      1.8
     ],
     "confidence": "uncertain"
    },
    {
     "id": "bath_a",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      6.75,
      23.0,
      8.6,
      24.8
     ],
     "area": 3.3,
     "labeled_dims": [
      1.8,
      1.8
     ],
     "confidence": "estimated"
    },
    {
     "id": "master",
     "kind": "master_bedroom",
     "name_ar": "غرفة نوم رئيسية",
     "rect": [
      8.75,
      19.3,
      12.75,
      24.8
     ],
     "area": 22.0,
     "labeled_dims": [
      4.0,
      5.5
     ],
     "confidence": "read"
    },
    {
     "id": "bed_2",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      4.3,
      19.3,
      8.6,
      22.75
     ],
     "area": 14.8,
     "labeled_dims": [
      4.2,
      3.5
     ],
     "confidence": "read"
    },
    {
     "id": "bath_b",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      0.15,
      17.6,
      2.65,
      19.05
     ],
     "area": 3.6,
     "labeled_dims": [
      2.5,
      1.5
     ],
     "confidence": "read"
    },
    {
     "id": "wc_c",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      10.25,
      17.6,
      12.75,
      19.05
     ],
     "area": 3.6,
     "labeled_dims": [
      2.5,
      1.5
     ],
     "confidence": "read"
    },
    {
     "id": "bath_d",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      0.15,
      15.9,
      1.95,
      17.35
     ],
     "area": 2.6,
     "labeled_dims": [
      1.4,
      1.5
     ],
     "confidence": "read"
    },
    {
     "id": "hall_n",
     "kind": "hall",
     "name_ar": "ممر",
     "rect": [
      2.65,
      17.35,
      10.25,
      19.3
     ],
     "area": 14.8,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "uncertain"
    },
    {
     "id": "kitchen",
     "kind": "kitchen",
     "name_ar": "مطبخ",
     "rect": [
      0.15,
      11.75,
      5.2,
      15.7
     ],
     "area": 19.9,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "estimated"
    },
    {
     "id": "sitting",
     "kind": "sitting",
     "name_ar": "صالة",
     "rect": [
      5.35,
      13.0,
      12.8,
      17.35
     ],
     "area": 32.4,
     "labeled_dims": [
      7.4,
      null
     ],
     "confidence": "estimated"
    },
    {
     "id": "hall_c",
     "kind": "hall",
     "name_ar": "ممر",
     "rect": [
      5.25,
      8.95,
      8.3,
      13.0
     ],
     "area": 12.4,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "uncertain"
    },
    {
     "id": "stairs",
     "kind": "stairs",
     "name_ar": "سلم",
     "rect": [
      2.2,
      9.15,
      5.25,
      11.55
     ],
     "area": 7.3,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "estimated"
    },
    {
     "id": "dining",
     "kind": "dining",
     "name_ar": "طعام",
     "rect": [
      8.3,
      7.05,
      12.75,
      11.55
     ],
     "area": 20.0,
     "labeled_dims": [
      4.5,
      4.5
     ],
     "confidence": "read"
    },
    {
     "id": "mens",
     "kind": "mens_majlis",
     "name_ar": "مجلس رجال",
     "rect": [
      4.25,
      3.55,
      8.15,
      8.95
     ],
     "area": 21.1,
     "labeled_dims": [
      3.8,
      5.4
     ],
     "confidence": "read"
    },
    {
     "id": "masab",
     "kind": "masab",
     "name_ar": "مشب",
     "rect": [
      4.25,
      0.2,
      8.15,
      3.45
     ],
     "area": 12.7,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "uncertain"
    },
    {
     "id": "lobby",
     "kind": "entrance",
     "name_ar": "مدخل",
     "rect": [
      8.3,
      0.2,
      11.5,
      3.45
     ],
     "area": 10.4,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "uncertain"
    },
    {
     "id": "wc_e",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      9.8,
      3.55,
      11.3,
      5.45
     ],
     "area": 2.9,
     "labeled_dims": [
      1.5,
      1.9
     ],
     "confidence": "estimated"
    },
    {
     "id": "park_w",
     "kind": "parking",
     "name_ar": "موقف سيارات",
     "rect": [
      0.15,
      0.05,
      4.05,
      8.95
     ],
     "area": 34.7,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "uncertain"
    },
    {
     "id": "park_e",
     "kind": "parking",
     "name_ar": "موقف سيارات",
     "rect": [
      11.6,
      0.2,
      14.55,
      6.8
     ],
     "area": 19.5,
     "labeled_dims": [
      null,
      null
     ],
     "confidence": "estimated"
    }
   ],
   "doors": [
    {
     "a": "bed_nw",
     "b": "hall_n",
     "on_side_of_a": "S",
     "confidence": "uncertain"
    },
    {
     "a": "bed_2",
     "b": "hall_n",
     "on_side_of_a": "S",
     "confidence": "uncertain"
    },
    {
     "a": "master",
     "b": "hall_n",
     "on_side_of_a": "S",
     "confidence": "uncertain"
    },
    {
     "a": "bath_b",
     "b": "hall_n",
     "on_side_of_a": "E",
     "confidence": "uncertain"
    },
    {
     "a": "wc_c",
     "b": "hall_n",
     "on_side_of_a": "W",
     "confidence": "uncertain"
    },
    {
     "a": "bath_d",
     "b": "hall_n",
     "on_side_of_a": "E",
     "confidence": "uncertain"
    },
    {
     "a": "kitchen",
     "b": "hall_n",
     "on_side_of_a": "E",
     "confidence": "uncertain"
    },
    {
     "a": "sitting",
     "b": "hall_n",
     "on_side_of_a": "N",
     "confidence": "uncertain"
    },
    {
     "a": "dining",
     "b": "hall_c",
     "on_side_of_a": "W",
     "confidence": "uncertain"
    },
    {
     "a": "dining",
     "b": "sitting",
     "on_side_of_a": "N",
     "confidence": "uncertain"
    },
    {
     "a": "mens",
     "b": "hall_c",
     "on_side_of_a": "N",
     "confidence": "uncertain"
    },
    {
     "a": "mens",
     "b": "lobby",
     "on_side_of_a": "E",
     "confidence": "uncertain"
    },
    {
     "a": "masab",
     "b": "lobby",
     "on_side_of_a": "E",
     "confidence": "uncertain"
    },
    {
     "a": "wc_e",
     "b": "lobby",
     "on_side_of_a": "W",
     "confidence": "uncertain"
    },
    {
     "a": "lobby",
     "b": "outside",
     "on_side_of_a": "S",
     "confidence": "uncertain"
    },
    {
     "a": "masab",
     "b": "outside",
     "on_side_of_a": "S",
     "confidence": "uncertain"
    },
    {
     "a": "dining",
     "b": "lobby",
     "on_side_of_a": "S",
     "confidence": "uncertain"
    }
   ],
   "windows": [
    {
     "room": "kitchen",
     "wall": "S",
     "confidence": "estimated"
    },
    {
     "room": "master",
     "wall": "E",
     "confidence": "estimated"
    },
    {
     "room": "sitting",
     "wall": "E",
     "confidence": "estimated"
    },
    {
     "room": "dining",
     "wall": "E",
     "confidence": "estimated"
    },
    {
     "room": "mens",
     "wall": "W",
     "confidence": "estimated"
    },
    {
     "room": "bed_nw",
     "wall": "E",
     "confidence": "estimated"
    }
   ]
  },
  {
   "id": "F",
   "name_ar": "الدور الأول",
   "rooms": [
    {
     "id": "bed_nw",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      2.2,
      18.75,
      7.6,
      22.8
     ],
     "area": 21.9,
     "confidence": "read"
    },
    {
     "id": "bed_ne",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      7.8,
      18.75,
      12.8,
      22.8
     ],
     "area": 20.3,
     "confidence": "read"
    },
    {
     "id": "wc_w",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      2.2,
      16.85,
      4.5,
      18.6
     ],
     "area": 4.0,
     "confidence": "read"
    },
    {
     "id": "wc_e",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      10.2,
      16.85,
      12.8,
      18.6
     ],
     "area": 4.6,
     "confidence": "read"
    },
    {
     "id": "bed_w",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      2.2,
      11.7,
      6.1,
      16.7
     ],
     "area": 19.5,
     "confidence": "read"
    },
    {
     "id": "sitting",
     "kind": "sitting",
     "name_ar": "صالة",
     "rect": [
      6.25,
      12.8,
      12.8,
      16.7
     ],
     "area": 25.5,
     "confidence": "read"
    },
    {
     "id": "bath_m",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      11.4,
      11.1,
      12.8,
      12.7
     ],
     "area": 2.2,
     "confidence": "estimated"
    },
    {
     "id": "bed_e",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      8.8,
      6.95,
      12.8,
      10.85
     ],
     "area": 15.6,
     "confidence": "read"
    },
    {
     "id": "dining",
     "kind": "dining",
     "name_ar": "غرفة طعام",
     "rect": [
      7.4,
      2.2,
      12.8,
      6.75
     ],
     "area": 24.6,
     "confidence": "read"
    },
    {
     "id": "bath_sw",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      2.2,
      7.4,
      3.8,
      9.0
     ],
     "area": 2.6,
     "confidence": "read"
    },
    {
     "id": "bed_sw",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      2.2,
      2.2,
      7.2,
      7.25
     ],
     "area": 25.2,
     "confidence": "read"
    },
    {
     "id": "stairs",
     "kind": "stairs",
     "name_ar": "درج",
     "rect": [
      1.2,
      9.25,
      5.4,
      11.5
     ],
     "area": 9.5,
     "confidence": "read"
    },
    {
     "id": "hall",
     "kind": "hall",
     "name_ar": "ممر",
     "rect": [
      4.5,
      16.7,
      8.85,
      18.75
     ],
     "area": 8.9,
     "confidence": "uncertain"
    }
   ]
  }
 ],
 "read_notes": [
  "Traced by eye from renders, snapped to 5 cm. confidence: read = matches a printed label; estimated = traced; uncertain = unclear.",
  "Setbacks, tables, stamps and logos are not copied.",
  "Roof not traced. Doors are guesses, use as a hint only."
 ],
 "mirrored": false
} as const
