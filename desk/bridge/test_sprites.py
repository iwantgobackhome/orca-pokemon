import unittest
import struct
from PIL import Image
from sprites import ROOT, NEAREST, companion_frames, native_frames, pack, ROWS, DISPLAY_SIZES, fit_motion


class CompanionArt(unittest.TestCase):
    def test_motion_packets_use_original_row_holds_and_detect_idle_copies(self):
        for species in (25, 1021):
            atlas = (ROOT/f"pets/{species}.codex-pet/spritesheet.webp").read_bytes()
            sparse = []
            for row, (_, delays, _) in enumerate(ROWS):
                packet = pack(atlas, species, row)
                key, w, h, count, flags = struct.unpack_from("<HBBBB", packet)
                self.assertEqual((species,len(delays),row), (key,count, flags & 127))
                sparse.append(bool(flags & 128))
                cursor = 6
                for expected in delays:
                    duration, = struct.unpack_from("<H", packet,cursor)
                    self.assertEqual(expected, duration)
                    cursor += 2
                    pixels = 0
                    while pixels < w*h:
                        pixels += packet[cursor]
                        cursor += 4
                    self.assertEqual(w*h,pixels)
                self.assertEqual(cursor,len(packet))
            self.assertTrue(sparse[0])
            if species==1021:
                self.assertGreater(sum(sparse),4)

    def test_whole_row_scale_keeps_the_six_friends_inside_the_same_height_band(self):
        for species in (25,1,4,7,133,54):
            atlas = (ROOT/f"pets/{species}.codex-pet/spritesheet.webp").read_bytes()
            for role,row in ((0,0),(1,8),(2,4),(3,3),(4,1),(5,2),(6,1),(6,3),(6,4),(6,6)):
                with self.subTest(species=species,role=role,row=row):
                    packet = pack(atlas,species|(role<<12),row)
                    _,w,h,count,_ = struct.unpack_from("<HBBBB",packet)
                    width_limit,target = DISPLAY_SIZES[role]
                    self.assertLessEqual(w,width_limit)
                    cursor=6
                    heights=[]
                    for frame in range(count):
                        cursor+=2
                        alpha=bytearray()
                        while len(alpha)<w*h:
                            repeat,_,value=struct.unpack_from("<BHB",packet,cursor)
                            cursor+=4
                            alpha.extend(bytes([value])*repeat)
                        _,top,_,bottom=Image.frombytes("L",(w,h),bytes(alpha)).getbbox()
                        heights.append(bottom-top)
                    self.assertLessEqual(max(heights),target)
                    self.assertGreaterEqual(max(heights),target-3)

    def test_enlargement_preserves_one_dot_eyes_and_outline_colours(self):
        source=Image.new("RGBA",(21,19),"tan")
        source.putpixel((7,8),(9,11,13,255))
        source.putpixel((13,8),(15,17,19,255))
        scaled,=fit_motion([source],57,34)
        self.assertTrue(32<=scaled.height<=34)
        self.assertEqual(set(source.getdata()),set(scaled.getdata()))

    def test_half_size_panel_keeps_the_atlas_pixel_grid(self):
        original = Image.new("RGBA", (6, 6))
        original.putdata([(x*40, y*40, 0, 255) for y in range(6) for x in range(6)])
        for atlas_scale in (3, 4, 5, 6):
            n = 6*atlas_scale
            panel = original.resize((n, n), NEAREST).resize((n//2, n//2), NEAREST)
            restored = native_frames([panel])[0]
            self.assertEqual(restored.size, original.size)
            self.assertEqual(restored.tobytes(), original.tobytes())

    def test_wild_and_lead_share_each_variant_even_for_rendered_species(self):
        for species in (133, 765):
            variants = []
            for shiny in (False, True):
                key = species | (2048 if shiny else 0)
                folder = "panel-idle-shiny" if shiny else "panel-idle"
                data = (ROOT/"pets"/folder/f"{species}.webp").read_bytes()
                lead = companion_frames(data, key, (80, 80))
                wild = companion_frames(data, key | (2 << 12), (80, 80))
                self.assertEqual(len(wild), 6)
                for a, b in zip(lead, wild):
                    self.assertEqual(a.tobytes(), b.tobytes())
                    self.assertTrue(set(a.getchannel("A").getdata()) <= {0, 255})
                    if species == 765:
                        self.assertLessEqual(len(a.convert("RGB").getcolors()), 24)
                variants.append(wild[0].tobytes())
            self.assertNotEqual(*variants)


if __name__ == "__main__":
    unittest.main()
