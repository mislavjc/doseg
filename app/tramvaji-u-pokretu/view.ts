export interface View {
  /** Map point in the middle of the screen, and CSS pixels per map unit. */
  x: number
  y: number
  k: number
}

export interface TramLight {
  /** Names one trip for as long as it runs. */
  id: string
  /** Its place among the day's trips of its line, one way. */
  nth: number
  broj: string
  /** Distance of the front along the line, and which way it goes. */
  s: number
  forward: boolean
  /** 0 to 1, for trams that begin or end their trip. */
  alpha: number
}
